import type { Plugin } from "vite";

/** Whether a request opens a screen of the avatar app, such as `/avatar/my-space`, and not one of its files. */
export const opensAvatarApp = (url: string | undefined, accept: string | undefined) =>
  /^\/avatar(?:[/?]|$)/.test(url ?? "") && Boolean(accept?.includes("text/html"));

/** Opens the avatar app at any address under `/avatar` in the dev server, as the API does for the packaged app. */
export function avatarAppPlugin(): Plugin {
  return {
    name: "gem-life-avatar-app",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.method === "GET" && opensAvatarApp(request.url, request.headers.accept))
          request.url = "/avatar/index.html";
        next();
      });
    },
  };
}
