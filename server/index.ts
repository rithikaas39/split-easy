import express from "express";
import { resolve } from "node:path";
import { createApp } from "./api.ts";
import { openDatabase } from "./db.ts";
import { configuredMail } from "./mail.ts";

const db = openDatabase();
const mail = configuredMail(db);
const app = createApp(db, mail);
const assets = resolve(process.env.WEB_DIST || "dist");
app.use(express.static(assets));
app.get(
  ["/", "/notifications/confirm", "/notifications/unsubscribe"],
  (_req, res) => res.sendFile(resolve(assets, "index.html")),
);
const port = Number(process.env.PORT || 3000);
const server = app.listen(port, "0.0.0.0", () =>
  console.log(`SplitEasy listening on port ${port}.`),
);
const timer =
  mail &&
  setInterval(() => {
    void mail
      .deliver()
      .catch(() =>
        console.error("SplitEasy could not process the email outbox."),
      );
  }, 3000);
function shutdown() {
  if (timer) clearInterval(timer);
  server.close();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
