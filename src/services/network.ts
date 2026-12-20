// Is this phone connected to the internet at all? Used only AFTER a request has failed, to tell the person the real reason.
const PROBES = ['https://www.cloudflare.com/cdn-cgi/trace', 'https://www.gstatic.com/generate_204'];

function probe(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    fetch(url, { method: 'GET', signal: controller.signal })
      .then((r) => resolve(r.status >= 200 && r.status < 500))
      .catch(() => resolve(false))
      .finally(() => clearTimeout(timer));
  });
}

/** true as soon as ANY probe answers; false only when all of them fail. */
export function checkInternet(): Promise<boolean> {
  return new Promise((resolve) => {
    let pending = PROBES.length;
    PROBES.forEach((u) =>
      probe(u).then((ok) => {
        if (ok) resolve(true);
        else if (--pending === 0) resolve(false);
      }),
    );
  });
}
