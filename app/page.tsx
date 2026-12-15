import fs from 'node:fs';
import path from 'node:path';
import Script from 'next/script';

function legacyHtml() {
  const file = fs.readFileSync(path.join(process.cwd(), 'public', 'index.html'), 'utf8');
  const head = file.match(/<head[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
  const body = file.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] || '';
  const styles = [...head.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]);
  const stylesheets = [...head.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["'][^>]*>/gi)].map(match => match[1]);
  const favicon = head.match(/<link[^>]+rel=["']icon["'][^>]+href=["']([^"']+)["'][^>]*>/i)?.[1] || '/favicon.svg';
  const scripts: Array<{ src?: string; content?: string }> = [];
  for (const match of body.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const src = match[1].match(/src=["']([^"']+)["']/i)?.[1];
    scripts.push(src ? { src } : { content: match[2] });
  }
  const markup = body.replace(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/gi, '');
  return { styles, stylesheets, favicon, scripts, markup };
}

export default function Page() {
  const legacy = legacyHtml();
  return (
    <>
      <Script src="/live-entry.js" strategy="beforeInteractive" />
      <Script src="/social-entry.js" strategy="beforeInteractive" />
      <link rel="icon" href={legacy.favicon.replace('/static/', '/')} type="image/svg+xml" />
      {legacy.stylesheets.map(link => <link key={link} rel="stylesheet" href={link.replace('/static/', '/')} />)}
      {legacy.styles.map((style, index) => <style key={index} dangerouslySetInnerHTML={{ __html: style }} />)}
      <div dangerouslySetInnerHTML={{ __html: legacy.markup }} />
      {legacy.scripts.map((script, index) => script.src
        ? <Script key={`script-${index}`} id={`sir-script-${index}`} src={script.src.replace('/static/', '/')} strategy="afterInteractive" />
        : <Script key={`script-${index}`} id={`sir-script-${index}`} strategy="afterInteractive" dangerouslySetInnerHTML={{ __html: script.content || '' }} />)}
    </>
  );
}
