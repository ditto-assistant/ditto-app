import { readFileSync } from "node:fs"
import { createTestRelayServer } from "./server"

const port = Number(process.env.PORT ?? 8787)
const read = (name: string) =>
  readFileSync(new URL(`../../example/${name}`, import.meta.url), "utf8")

createTestRelayServer({
  "/": { type: "text/html; charset=utf-8", body: read("index.html") },
  "/example.js": { type: "text/javascript", body: read("example.js") },
}).listen(port, "127.0.0.1", () => {
  console.log(`Test relay and example: http://127.0.0.1:${port}`)
  console.log("For made-up data only. It forgets everything when it stops.")
})
