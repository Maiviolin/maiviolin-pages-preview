import trial from "./worker.mjs";

export default {
  fetch(request, env) {
    // Pages serves directory indexes at their canonical trailing-slash URL.
    const assets = {
      fetch(asset) {
        const url = new URL(asset.url);
        if (!url.pathname.endsWith("/index.html")) return env.ASSETS.fetch(asset);
        url.pathname = url.pathname.slice(0, -"index.html".length);
        return env.ASSETS.fetch(new Request(url, asset));
      },
    };
    return trial.fetch(request, { ...env, ASSETS: assets });
  },
};
