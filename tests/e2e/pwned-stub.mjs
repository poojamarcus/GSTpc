// Stands in for the leaked-password service in tests: only "Password12345" is leaked.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const leaked = createHash("sha1").update("Password12345").digest("hex").toUpperCase();
createServer((req, res) => {
  const prefix = req.url.split("/").pop();
  res.end(prefix === leaked.slice(0, 5) ? `${leaked.slice(5)}:42\r\n` : "0000000000000000000000000000000000A:0\r\n");
}).listen(3199, "127.0.0.1");
