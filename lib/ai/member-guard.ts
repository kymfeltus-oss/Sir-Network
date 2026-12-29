import "server-only";

import { dbAll, ensureDatabaseSchema } from "@/lib/db";
import { executiveAccountId } from "@/lib/executive/identity";

/* Keeps members out of the AI. askClaude and cohostSpeaker are the only two ways out to an AI service, and both ask here
   before they send. Nothing from chat or gifts is put into a request in the first place: this catches what the owner
   types or pastes. Privacy Policy, "AI services", promises it, so change the two together. */

/** Chat this recent is compared with what is about to be sent. */
const CHAT_MS = 3 * 24 * 60 * 60_000;
/** This many words in a row from one chat message count as its text. */
const CHAT_RUN = 7;
const CHAT_SHORT = 5;

const EMAIL = /[^\s@<>()"']+@[^\s@<>()"']+\.[^\s@<>()"']{2,}/u;
const MENTION = /(^|[^\p{L}\p{N}])@[\p{L}\p{N}_]/u;
const PHONE = /(?:\+?\d[\s().-]*){10,}|\b\d{3}[-.]\d{4}\b/;

/** The show's own words. A member who uses one as a name cannot stop the co-host from saying it. */
const SHOW_WORDS = ["sir", "society", "network", "co", "host", "cohost"];

/* Words people also use as names or usernames. Alone, one of these counts as a name only where it is written like one:
   "thank you, Grace" does and "say grace" does not. Any other single word counts however it is written. */
const COMMON = new Set(`a about after again all along already also always am amazing an and angel another any anyone april are around art as ask at august autumn away
baby back bad ball band bar be bear beat beats beautiful beauty because bed been before being believe best better between big bird birthday black bless blessed blessing blessings blue body bold book boss both boy boys brand brave bread break bright bring brother brothers brown build business but butter buy by
call calm came camera can candy car care cash celebrate celebration chance change chat check cheer cherry chef child children chill choice christmas church city class classic clean clear close club coach coffee cold color come comedy comfort coming community concert cook cookie cool could country couple courage crew crown crystal culture cup cute
dad daddy daily dance dancer dancing dark date dawn day days deal dear december deep design diamond did different dinner do doctor does dog doing done door down dream dreams dress drink drive drop during each early earth easter easy eat eight else end energy enjoy even evening event ever every everybody everyone everything
face fact faith fall family famous fan fans far fashion fast father favorite fear february feel feeling few fight film final find fine fire first fit five flavor flow flower focus follow food for forever forward found four free fresh friday friend friends from fruit full fun funny future
game games garden gave gem generation gentle get gift gifts ginger girl girls give giving glad glory go goal god going gold golden gone good got grace grand grateful gray great green ground group grow guest guitar guy guys
had hair half hall hand hands happen happy hard has have he head health hear heart hearts heat heaven hello help her here hero hey hi high hill him his history hit hold holiday holy home honest honey honor hope host hot hour house how huge hug human hunter hype
i ice idea if important in inside inspire into invite is it its january jazz jewel job join journey joy judge juicy july june just justice keep key kid kids kind king kings kitchen know
lady land last late laugh launch lead leader learn least leave legacy legend legends less let letter level life lift light lights like lily line lion list listen little live living local long look lord lot loud love loved lovely lover low loyal luck lucky lunch luxury
made magic make man many march mark market marvelous master matter may maybe me mean meet melody member members men mercy message midnight might mind mine miss moment moments monday money month moon more morning most mother move movie movies much music must my
name nation natural nature need never new news next nice night nine no noble north not nothing november now number ocean october of off office official often oh ok okay old olive on once one only open or orange original other our out outside over own
page paint paper part party passion past patience pay peace peach pearl pen people pepper perfect person phone photo piano pick picture pink place plan play player please poem poet poetry point pop positive power powerful praise pray prayer present pretty pride prince princess prize producer promise proud purple purpose put
queen queens question quick quiet radio rain ready real really red relax remember respect rest rich ride right ring rise river road robin rock role roll room rose round royal royalty ruby run
said saint same sassy saturday save savvy say school sea season seat second see self send sense september series serious service set seven shade shadow shape share she shine shop short should show side silver simple sing singer sister sisters sit six sky sleep slow small smart smile smooth snow so social some somebody someone something song songs soon soul sound south space speak special spice spirit sport sports spring stage stand star stars start stay step still stone stop storm story strength strong studio style success such sugar summer sun sunday sunny sunshine super support sure surprise sweet
table take talent talk tea teacher team ten thank thanks that the their them then there these they thing things think this those three through thursday ticket tiger till time times to today together told tomorrow tonight too top topic touch town travel treasure treat tree true trust truth try tuesday tune turn tv two
under union unique unity universe until up us use velvet very vibe vibes victory video view violet vision visit voice vote wait walk wall want war warm was watch water wave way we wear wednesday week weekend welcome well went were west what when where which while white who whole why wild will win wind wine winner winter wisdom wise wish with woman women wonder wonderful word words work world worship worth would wow write writer
year years yellow yes yesterday yet you young your yours youth zone`.split(/\s+/));

type Word = { text: string; capital: boolean; starts: boolean; comma: boolean };

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "");

function words(text: string): Word[] {
  const source = plain(text);
  // In a line typed all in capitals, a capital letter says nothing.
  const mixed = /\p{Ll}/u.test(source);
  return [...source.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => {
    const before = source.slice(0, match.index).replace(/["'“”‘’(\s-]+$/u, (space) => space.includes("\n") ? "\n" : "");
    return {
      text: match[0].toLowerCase(),
      capital: mixed && /^\p{Lu}/u.test(match[0]),
      starts: !before || /[.!?:\n]$/u.test(before),
      comma: /^\s*,/u.test(source.slice(match.index + match[0].length)),
    };
  });
}

const key = (text: string) => words(text).map((word) => word.text);

/** Every piece of text inside a value, however deep. */
export function textsIn(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  return value && typeof value === "object" ? Object.values(value).flatMap(textsIn) : [];
}

type Person = { id: number | string; handle: string | null; name: string | null; full_name: string | null; role: string | null; is_automated: unknown };

async function membersAndHosts() {
  const people = await dbAll<Person>("SELECT u.id,u.handle,u.name,u.role,u.is_automated,i.full_name FROM users u LEFT JOIN identity_users i ON i.legacy_user_id=u.id WHERE u.role<>'deleted'");
  const hosts = new Set([executiveAccountId("sir-william"), executiveAccountId("kym-feltus")]);
  const isHost = (person: Person) => person.role === "owner" || hosts.has(Number(person.id));
  // Simulated accounts are nobody's name.
  return { members: people.filter((person) => !isHost(person) && !Number(person.is_automated)), hosts: people.filter(isHost) };
}

/** Accounts that wrote in chat or sent a gift lately, whose first names count too. */
async function peopleInTheRoom() {
  const since = Date.now() - CHAT_MS;
  const [chat, gifts] = await Promise.all([
    dbAll<{ user_id: number | string; body: string }>("SELECT user_id,body FROM sir_live_chat_messages WHERE created>? ORDER BY created DESC LIMIT 2000", [since]),
    dbAll<{ id: number | string }>("SELECT DISTINCT sender_user_id AS id FROM (SELECT sender_user_id FROM live_gift_events ORDER BY id DESC LIMIT 500) recent"),
  ]);
  return { ids: new Set([...chat.map((row) => Number(row.user_id)), ...gifts.map((row) => Number(row.id))]), chat: chat.map((row) => row.body) };
}

function quotesChat(text: string[], chat: string[]) {
  const said = ` ${text.join(" ")} `;
  return chat.some((body) => {
    const message = key(body);
    if (message.length < CHAT_SHORT) return false;
    if (message.length < CHAT_RUN) return said.includes(` ${message.join(" ")} `);
    for (let at = 0; at + CHAT_RUN <= message.length; at += 1) if (said.includes(` ${message.slice(at, at + CHAT_RUN).join(" ")} `)) return true;
    return false;
  });
}

/**
 * Why this text must not go to an AI service, in words for the owner, or null when it may. `allow` holds the co-host's
 * own name. The hosts' names are public parts of the show and are allowed.
 */
export async function memberInfoIn(value: unknown, allow: string[] = []): Promise<string | null> {
  const texts = textsIn(value);
  if (!texts.length) return null;
  for (const text of texts) {
    if (EMAIL.test(text)) return "It has an email address in it.";
    if (MENTION.test(text)) return "It has an @username in it.";
    if (PHONE.test(text)) return "It has a phone number in it.";
  }
  await ensureDatabaseSchema();
  const [{ members, hosts }, room] = await Promise.all([membersAndHosts(), peopleInTheRoom()]);
  const free = new Set([...SHOW_WORDS, ...[...allow, ...hosts.flatMap((host) => [host.name ?? "", host.handle ?? "", host.full_name ?? ""])].flatMap(key)]);

  // First word of a name to the names that begin with it.
  const names = new Map<string, { parts: string[]; inRoom: boolean }[]>();
  const add = (parts: string[], inRoom: boolean) => {
    if (!parts.length || parts.join("").length < 2 || parts.every((part) => free.has(part))) return;
    names.set(parts[0], [...names.get(parts[0]) ?? [], { parts, inRoom }]);
  };
  for (const member of members) {
    const inRoom = room.ids.has(Number(member.id));
    for (const name of [member.handle, member.name, member.full_name]) {
      const parts = key(name ?? "");
      add(parts, inRoom);
      if (inRoom && parts.length > 1 && parts[0].length > 2) add(parts.slice(0, 1), true);
    }
  }

  for (const text of texts) {
    const spoken = words(text);
    for (let at = 0; at < spoken.length; at += 1) {
      for (const { parts, inRoom } of names.get(spoken[at].text) ?? []) {
        const run = spoken.slice(at, at + parts.length);
        if (run.length < parts.length || run.some((word, index) => word.text !== parts[index])) continue;
        const ordinary = parts.every((part) => COMMON.has(part) || part.length < 3 || /^\d+$/.test(part));
        const asName = run.every((word) => word.capital) && (inRoom || !run[0].starts || run.at(-1)!.comma);
        if (!ordinary || asName) return `“${parts.join(" ")}” is a member's name or username.`;
      }
    }
    if (quotesChat(spoken.map((word) => word.text), room.chat)) return "It repeats a member's chat message.";
  }
  return null;
}
