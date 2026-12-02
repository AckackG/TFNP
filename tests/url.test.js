import { test } from "node:test";
import assert from "node:assert/strict";
import { getNavigationUrl, normalizeUrl } from "../js/url.js";

test("补全协议、小写主机名、去掉默认端口和结尾斜杠", () => {
  assert.equal(normalizeUrl("Example.COM"), "https://example.com/");
  assert.equal(normalizeUrl("https://example.com:443/a/b/"), "https://example.com/a/b");
  assert.equal(normalizeUrl("http://example.com:80"), "http://example.com/");
  assert.equal(normalizeUrl("https://example.com//a//b#hash"), "https://example.com/a/b#hash");
});

test("带端口但没写协议的地址", () => {
  assert.equal(normalizeUrl("localhost:8080/x"), "https://localhost:8080/x");
  assert.equal(normalizeUrl("nas.home:5000"), "https://nas.home:5000/");
});

test("拒绝危险协议和无效输入", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "vbscript:x", "", "   ", null, 5]) {
    assert.equal(normalizeUrl(bad), "");
  }
});

test("其他协议原样保留", () => {
  assert.equal(normalizeUrl("chrome://extensions/"), "chrome://extensions");
});

test("保存和打开时保留路径、查询和片段，裸域名自动补协议", () => {
  assert.equal(getNavigationUrl("Example.com"), "https://example.com/");
  const url = "https://example.com/docs//guide/?lang=zh#/install/";
  assert.equal(getNavigationUrl(url), url);
  assert.notEqual(normalizeUrl("example.com/#/a"), normalizeUrl("example.com/#/b"));
  assert.equal(getNavigationUrl("javascript:alert(1)"), "");
});
