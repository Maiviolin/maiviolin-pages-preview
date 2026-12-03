import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function installRegionalNavigation(root) {
  const name = "regional-navigation-v1.js";
  await copyFile(new URL("./" + name, import.meta.url), join(root, name));
  const script = '<script src="/' + name + '"></script>';
  async function visit(dir) {
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.name.endsWith(".html")) {
        const html = await readFile(path,"utf8");
        if (!html.includes(script)) await writeFile(path,html.replace(/<head(?:\s[^>]*)?>/i, match => match + script));
      }
    }
  }
  await visit(root);
}
