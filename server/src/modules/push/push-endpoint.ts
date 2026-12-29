/** Push services of Chrome, Edge, Firefox and Safari. */
const PUSH_HOSTS = /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*(?:push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com))$/;

/** The server posts to this address, so nothing but a known push service is accepted. */
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || !URL.canParse(value)) return false;
  const { protocol, hostname, port, username, password } = new URL(value);
  return protocol === 'https:' && !port && !username && !password && PUSH_HOSTS.test(hostname);
}
