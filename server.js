const http = require("http");
const fs = require("fs");
const path = require("path");

const root = __dirname;
const port = Number(process.env.PORT) || 8765;
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  const file = path.normalize(path.join(root, pathname));
  if (!file.startsWith(root)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(file, (error, bytes) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const name = path.basename(file).toLowerCase();
    const ext = path.extname(file).toLowerCase();
    const type = name === "manifest.json" ? "application/manifest+json" : (types[ext] || "application/octet-stream");
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
    res.end(bytes);
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`house-pin-map listening on ${port}`);
});
