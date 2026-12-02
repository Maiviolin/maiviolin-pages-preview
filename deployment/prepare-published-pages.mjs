import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { regionalMembershipPath, standardMembershipForm } from "../data/membership-form.mjs";

// The first public release is a fixed, audited archive. Apply reviewable changes to that
// release during its Netlify build. Keep original immutable JS URLs available to open tabs.
export async function preparePublishedPages(root, sitemapPaths, transport = fetch) {
  const assets = join(root, "assets");
  const names = (await readdir(assets)).filter(name => /^[\w.$-]+\.js$/.test(name));
  const version = createHash("sha256")
    .update(await readFile(new URL(import.meta.url)))
    .update(regionalMembershipPath)
    .update(standardMembershipForm)
    .digest("hex")
    .slice(0, 10);
  const scripts = new Map(await Promise.all(names.map(async name => [name, await readFile(join(assets, name), "utf8")])));
  const changed = new Set(names.filter(name => scripts.get(name).includes(standardMembershipForm)));
  // ES module importers must start using a new URL if their dependency changes.
  let previous;
  do {
    previous = changed.size;
    for (const [name, source] of scripts) {
      if ((source.match(/[\w.$-]+\.js\b/g) ?? []).some(reference => changed.has(reference))) changed.add(name);
    }
  } while (previous !== changed.size);

  const revisions = new Map([...changed].map(name => [name, name.slice(0, -3) + "." + version + ".js"]));
  function upgrade(source) {
    return source
      .replace(/[\w.$-]+\.js\b/g, name => revisions.get(name) ?? name)
      .replaceAll(standardMembershipForm, regionalMembershipPath);
  }
  for (const [original, revised] of revisions) {
    await writeFile(join(assets, revised), upgrade(scripts.get(original)));
  }
  for (const path of sitemapPaths) {
    const page = path.slice(1);
    for (const filename of [join(root, page, "index.html"), join(root, (page || "index") + ".rsc")]) {
      const source = await readFile(filename, "utf8");
      await writeFile(filename, upgrade(source));
    }
  }
  const fanClub = await readFile(join(root, "fan-club/index.html"), "utf8");
  if (fanClub.split('href="' + regionalMembershipPath + '"').length !== 3) throw Error("Membership entry points were not preserved.");
  const rules = await readFile(new URL("./legacy-redirects.txt", import.meta.url), "utf8");
  for (const line of rules.trim().split("\n")) {
    const [from, to, status] = line.split(" ");
    if (!(from.startsWith("/") && !from.startsWith("//") && to.startsWith("/") && !to.startsWith("//") && status === "301")) throw Error("Unexpected legacy redirect");
    if (!sitemapPaths.includes(new URL(to, "https://maiviolin.com").pathname.replace(/\/$/, "") || "/")) throw Error("Legacy redirect does not point to a public page.");
  }
  await writeFile(join(root, "_redirects"), "/.rsc /index.rsc 200\n" + rules);
  const backend = "https://mai-suzuki-violinist.clair-de-lune-mai-s.chatgpt.site";
  const rss = await transport(backend + "/news-feed.xml", { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!rss.ok || !rss.headers.get("content-type")?.includes("application/rss+xml")) throw Error("The public news feed is unavailable.");
  const xml = await rss.text();
  if (!xml.includes('<rss version="2.0"') || !xml.includes("https://maiviolin.com/news-feed.xml")) throw Error("The public news feed has changed format.");
  await writeFile(join(root, "news-feed.xml"), xml);
  const headers = await readFile(join(root, "_headers"), "utf8");
  await writeFile(join(root, "_headers"), headers + "\n/news-feed.xml\n  Content-Type: application/rss+xml; charset=utf-8\n");
  const policy = await readFile(new URL("./production-robots.txt", import.meta.url), "utf8");
  if (!policy.includes("OAI-SearchBot") || !policy.includes("https://maiviolin.com/sitemap.xml") || /^Disallow: \/$/m.test(policy)) {
    throw Error("The official robots.txt could not be verified.");
  }
  await mkdir("netlify/policy", { recursive: true });
  await writeFile("netlify/policy/public-index-policy.json", JSON.stringify({ paths: [...sitemapPaths, "/sitemap.xml", "/news-feed.xml"], robots: policy }));
}
