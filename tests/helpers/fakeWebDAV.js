// 内存版 WebDAV 服务器，替换 globalThis.fetch。行为参考坚果云：
// 父目录不存在时 PUT 返回 409；认证错误返回 401。
export const createFakeWebDAV = ({ baseUrl = "https://dav.example.com/dav/", user = "u", pass = "p" } = {}) => {
  const files = new Map(); // path -> Uint8Array
  const dirs = new Set([""]);
  const log = [];
  const hooks = { beforeRequest: null };
  const expectedAuth = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

  const toPath = (url) => decodeURIComponent(url.slice(baseUrl.length)).replace(/\/$/, "");
  const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

  const fetch = async (url, options = {}) => {
    const method = options.method || "GET";
    const path = toPath(String(url));
    log.push(`${method} ${path}`);
    if (hooks.beforeRequest) await hooks.beforeRequest(method, path);
    if (options.headers?.Authorization !== expectedAuth) {
      return new Response("", { status: 401, statusText: "Unauthorized" });
    }

    switch (method) {
      case "GET": {
        if (!dirs.has(parentOf(path))) return new Response("", { status: 409, statusText: "Conflict" });
        if (!files.has(path)) return new Response("", { status: 404, statusText: "Not Found" });
        return new Response(files.get(path), { status: 200 });
      }
      case "PUT": {
        if (!dirs.has(parentOf(path))) return new Response("", { status: 409, statusText: "Conflict" });
        const body = options.body;
        const bytes =
          typeof body === "string"
            ? new TextEncoder().encode(body)
            : new Uint8Array(await body.arrayBuffer());
        files.set(path, bytes);
        return new Response(null, { status: 201, statusText: "Created" });
      }
      case "PROPFIND": {
        return dirs.has(path) || files.has(path)
          ? new Response("", { status: 207 })
          : new Response("", { status: 404, statusText: "Not Found" });
      }
      case "MKCOL": {
        dirs.add(path);
        return new Response(null, { status: 201 });
      }
      default:
        return new Response("", { status: 405 });
    }
  };

  // 读取云端文件（自动解压 gzip）
  const readJson = async (path) => {
    const bytes = files.get(path);
    if (!bytes) return null;
    const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
    const stream = new Blob([bytes]).stream();
    const text = await new Response(
      isGzip ? stream.pipeThrough(new DecompressionStream("gzip")) : stream
    ).text();
    return JSON.parse(text);
  };

  const writeJson = (path, data) => {
    dirs.add(parentOf(path));
    files.set(path, new TextEncoder().encode(JSON.stringify(data)));
  };

  return { fetch, files, dirs, log, hooks, readJson, writeJson, baseUrl, user, pass };
};
