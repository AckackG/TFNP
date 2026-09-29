/**
 * WebDAV 客户端封装
 * 用于处理与 WebDAV 服务器的底层通信
 * 集成 Gzip 压缩/解压功能
 */
export const encodeBasicAuth = (username, password) => {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
};

export class WebDAVClient {
  /**
   * @param {string} url - 服务器地址 (e.g. https://dav.jianguoyun.com/dav/)
   * @param {string} username
   * @param {string} password
   */
  constructor(url, username, password) {
    this.baseUrl = url.endsWith("/") ? url : url + "/";
    this.username = username;
    this.password = password;
    this.baseDir = "TFNewPage/";
    // 缓存"目录已确认"的 Promise，避免每次读写都重复发 PROPFIND（坚果云对请求频率限制较严）
    this._dirReady = null;
  }

  get headers() {
    const token = encodeBasicAuth(this.username, this.password);
    return {
      Authorization: `Basic ${token}`,
      "Content-Type": "application/json",
    };
  }

  // 统一的请求入口：网络错误与认证失败转换为可读的中文提示
  async request(url, options) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      throw new Error("无法连接到 WebDAV 服务器，请检查网络或服务器地址。");
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error("WebDAV 认证失败，请检查用户名和应用密码。");
    }
    return response;
  }

  // 写入文件；父目录不存在时（404/409）创建目录后重试一次
  async put(filename, body, contentType) {
    const url = this.baseUrl + this.baseDir + filename;
    const send = () =>
      this.request(url, {
        method: "PUT",
        headers: { ...this.headers, "Content-Type": contentType },
        body,
      });

    let response = await send();
    if (response.status === 404 || response.status === 409) {
      await this.ensureDirectory();
      response = await send();
    }
    if (!response.ok) {
      throw new Error(`上传失败: ${response.status} ${response.statusText}`);
    }
  }

  async checkConnection() {
    try {
      const response = await fetch(this.baseUrl, {
        method: "PROPFIND",
        headers: { ...this.headers, Depth: "0" },
      });
      return response.status < 400;
    } catch (error) {
      console.error("WebDAV 连接检查失败:", error);
      return false;
    }
  }

  async ensureDirectory() {
    // 单个 client 实例生命周期内只确认一次；失败则清空缓存以便后续重试
    if (this._dirReady) return this._dirReady;
    this._dirReady = this._ensureDirectory().catch((err) => {
      this._dirReady = null;
      throw err;
    });
    return this._dirReady;
  }

  async _ensureDirectory() {
    const dirUrl = this.baseUrl + this.baseDir;
    const checkRes = await this.request(dirUrl, {
      method: "PROPFIND",
      headers: { ...this.headers, Depth: "0" },
    });

    if (checkRes.status === 404) {
      const createRes = await this.request(dirUrl, {
        method: "MKCOL",
        headers: this.headers,
      });
      if (!createRes.ok && createRes.status !== 405) {
        throw new Error(`无法创建目录: ${createRes.statusText}`);
      }
    } else if (!checkRes.ok) {
      throw new Error(`无法访问目录: ${checkRes.statusText}`);
    }
  }

  /**
   * 下载文件 (支持自动识别 Gzip 压缩)
   * 不预先检查目录：目录或文件不存在都返回 null，每次检查只需一个请求
   */
  async getFile(filename) {
    const url = this.baseUrl + this.baseDir + filename;

    const response = await this.request(url, {
      method: "GET",
      headers: this.headers,
    });

    // 坚果云在父目录不存在时对 GET 返回 409，与 404 一样视为“文件不存在”
    if (response.status === 404 || response.status === 409) return null;
    if (!response.ok) throw new Error(`下载失败: ${response.status}`);

    const blob = await response.blob();
    if (blob.size === 0) return null;

    // 检查 Gzip Magic Number (1F 8B)
    // 这样既能兼容旧的 .json 文件，也能处理新的 .gz 文件
    const arr = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
    const isGzip = arr.length >= 2 && arr[0] === 0x1f && arr[1] === 0x8b;

    if (isGzip) {
      try {
        // 使用原生 API 解压
        const ds = new DecompressionStream("gzip");
        const stream = blob.stream().pipeThrough(ds);
        const decompressedResponse = new Response(stream);
        return await decompressedResponse.json();
      } catch (e) {
        console.error("Gzip 解压失败，尝试作为普通文本解析", e);
        const text = await blob.text();
        return JSON.parse(text);
      }
    } else {
      // 普通文本
      const text = await blob.text();
      return JSON.parse(text);
    }
  }

  /**
   * 上传文件 (强制使用 Gzip 压缩)
   */
  async putFile(filename, data) {
    const sourceBlob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const compressedStream = sourceBlob.stream().pipeThrough(new CompressionStream("gzip"));
    // 转回 Blob：fetch 直接传 stream 在部分环境有兼容性问题
    const compressedBlob = await new Response(compressedStream).blob();
    await this.put(filename, compressedBlob, "application/gzip");
  }

  /**
   * 上传普通 JSON 文件 (不压缩)
   * 用于 meta.json 等小文件
   */
  async putFileJson(filename, data) {
    await this.put(filename, JSON.stringify(data), "application/json");
  }
}
