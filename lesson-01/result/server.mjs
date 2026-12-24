import http from "node:http";
import { readFile } from "node:fs/promises";
const types = { "index.html": "text/html", "main.js": "text/javascript", "style.css": "text/css", "robot.svg": "image/svg+xml" };
const server = http.createServer(async (req, res) => {
  const name = req.url === "/" ? "index.html" : req.url.slice(1);
  if (!Object.hasOwn(types, name)) return res.writeHead(404).end();
  try {
    const file = await readFile(new URL(name, import.meta.url));
    res.writeHead(200, { "Content-Type": types[name] + "; charset=utf-8", "Cache-Control": "no-store" });
    res.end(file);
  } catch {
    res.writeHead(404).end();
  }
});
server.on("error", err => {
  console.error(err.code === "EADDRINUSE" ? "Порт 8080 занят. Закрой предыдущий сервер." : err.message);
  process.exitCode = 1;
});
server.listen(8080, "127.0.0.1", () => console.log("http://localhost:8080"));
