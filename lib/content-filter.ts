/* Stops the worst words before they are posted, as the app stores require. It is narrow on purpose: hate slurs, sexual
   content about children, threats, and telling someone to harm themselves. Swearing is allowed. Everything else is for
   reports and moderators. */

export const OBJECTIONABLE_MESSAGE = 'This can’t be posted because it includes language our Terms don’t allow. Edit it and try again.';

const LOOKALIKES: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i' };

/** Plain letters: accents, hidden characters, look-alike digits and drawn-out letters are undone. */
function plain(value: string) {
  const letters = value.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '').toLowerCase()
    .replace(/(?<=\p{L})[0134579@$!|]+(?=\p{L})/gu, (marks) => [...marks].map((mark) => LOOKALIKES[mark] ?? mark).join(''))
    // s p a c e d or s.p.a.c.e.d words
    .replace(/(?<![\p{L}\p{N}])(?:\p{L}[\s._*-]){3,}\p{L}(?![\p{L}\p{N}])/gu, (word) => word.replace(/[^\p{L}]/gu, ''));
  return ` ${letters.replace(/(\p{L})\1{2,}/gu, '$1$1').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/* Whole words only, so place names and surnames that contain one are not caught. Kiké Hernández is a ballplayer. */
const SLURS = /\b(?:nigger|faggot|kike(?! hernandez)|wetback|gook|raghead|towelhead|beaner|tranny|shemale|sandnigger|porchmonkey|jigaboo)s?\b/;
const CHILD = '(?:child(?:ren)?|kids?|minors?|toddlers?|preteens?|underage(?: (?:girls?|boys?|teens?))?|little (?:girls?|boys?))';
const PATTERNS = [
  SLURS,
  new RegExp(`\\b(?:${CHILD} (?:porn|nudes?|sex videos?)|(?:porn|nudes?) (?:of|with) ${CHILD}|sex with (?:a |an )?${CHILD}|cp (?:links?|videos?|trade|trading))\\b`),
  // Not someone pleading with a friend not to, or talking about what a person was told.
  /(?<!\b(?:dont|don t|not|never|ever|cant|can t|wanna|(?:want|wants|wanted|trying|tried|going|don ?t have|don ?t need) to|(?:tells?|told|telling|asks?|asked) (?:\w+ )?to|(?:said|says|saying|messaged|texted|commented)) )\b(?:kill|hang) (?:yo)?ur ?self\b|\bkys\b/,
  // Not a quote of someone else's threat, nor "with kindness".
  /(?<!\b(?:said|says|saying|told me|texted|messaged|yelled) )\b(?:(?:i ?m|im|i am|we re|we are|i|we) (?:gonna|going to|will|ll|about to)|ill) (?:kill|rape|murder|stab|lynch) (?:you|u|him|her|them)\b(?! with (?:kindness|love|laughter))/,
  /\b(?:gas|exterminate|lynch|kill all|death to) (?:the |all )?(?:jews|muslims|blacks|gays|immigrants|christians|whites|asians|mexicans)\b/,
];

export const isObjectionable = (value: string) => { const words = plain(value); return PATTERNS.some((pattern) => pattern.test(words)); };
