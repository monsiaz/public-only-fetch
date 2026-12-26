export interface AnsweringLayer {
  /** The product that refused, when a signature names it. */
  product?: string;
  /** The header or body line the name rests on, or the `server` header when nothing matched. */
  signal?: string;
}

interface Answer {
  headers: Record<string, string>;
  bodyStart: string;
}

type Signature = (answer: Answer) => AnsweringLayer | undefined;

const header = (name: string, product: string, test: (value: string) => boolean = () => true): Signature => {
  return ({ headers }) =>
    headers[name] !== undefined && test(headers[name]) ? { product, signal: `${name}: ${headers[name]}` } : undefined;
};

const body = (pattern: RegExp, product: string, server?: RegExp): Signature => {
  return ({ headers, bodyStart }) => {
    const found = pattern.exec(bodyStart);
    if (!found || (server && !server.test(headers.server ?? ''))) return undefined;
    return { product, signal: found[0] };
  };
};

// Headers first: a header is set by the product itself, a body line can be imitated by any page.
const SIGNATURES: Signature[] = [
  header('cf-mitigated', 'Cloudflare'),
  header('x-datadome', 'DataDome'),
  header('server', 'DataDome', (value) => /^datadome$/i.test(value)),
  header('x-vercel-mitigated', 'Vercel'),
  header('x-sucuri-block', 'Sucuri'),
  header('x-sucuri-id', 'Sucuri'),
  header('server', 'Sucuri', (value) => /sucuri/i.test(value)),
  header('x-iinfo', 'Imperva'),
  header('x-cdn', 'Imperva', (value) => /imperva|incapsula/i.test(value)),
  body(/Just a moment\.\.\./, 'Cloudflare', /cloudflare/i),
  body(/Attention Required! \| Cloudflare/, 'Cloudflare', /cloudflare/i),
  body(/error code: 10\d\d/, 'Cloudflare', /cloudflare/i),
  body(/Reference #[0-9a-f.]+/i, 'Akamai', /akamai/i),
  body(/Incapsula incident ID/i, 'Imperva'),
];

/** Names what answered a refused request. With no signature it still reports the `server` header, and no product. */
export function answeringLayer(answer: Answer): AnsweringLayer {
  for (const signature of SIGNATURES) {
    const layer = signature(answer);
    if (layer) return layer;
  }
  return answer.headers.server ? { signal: `server: ${answer.headers.server}` } : {};
}
