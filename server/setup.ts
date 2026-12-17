import { openDatabase, transaction } from "./db.ts";
import { splitExpense } from "./money.ts";

const seed = process.argv.includes("--seed");
if (seed && process.env.NODE_ENV === "production")
  throw new Error("Sample data cannot be added in production.");
const db = openDatabase();
try {
  if (!seed) console.log("SQLite schema is ready.");
  else {
    const created = transaction(db, () => {
      const sample = "weekend-in-goa-v1";
      if (db.prepare("SELECT 1 FROM groups WHERE sample_key=?").get(sample))
        return false;
      const groupId = Number(
        db
          .prepare("INSERT INTO groups (name,sample_key) VALUES (?,?)")
          .run("Goa weekend", sample).lastInsertRowid,
      );
      const member = db.prepare(
        "INSERT INTO members (group_id,name,name_key) VALUES (?,?,?)",
      );
      const [asha, diya, kiran] = ["Asha", "Diya", "Kiran"].map((name) =>
        Number(member.run(groupId, name, name.toLowerCase()).lastInsertRowid),
      );
      const add = db.prepare(
        "INSERT INTO expenses (group_id,payer_id,description,date,paise,split) VALUES (?,?,?,?,?,?)",
      );
      const share = db.prepare("INSERT INTO expense_shares VALUES (?,?,?,?,?)");
      for (const entry of [
        {
          payer: asha,
          description: "Dinner by the beach",
          date: "2025-02-16",
          paise: 78000,
          people: [asha, diya, kiran],
        },
        {
          payer: diya,
          description: "Airport taxi",
          date: "2025-02-15",
          paise: 48000,
          people: [asha, diya, kiran],
        },
      ]) {
        const expenseId = Number(
          add.run(
            groupId,
            entry.payer,
            entry.description,
            entry.date,
            entry.paise,
            "equal",
          ).lastInsertRowid,
        );
        for (const part of splitExpense(
          entry.paise,
          "equal",
          entry.people.map((memberId) => ({ memberId })),
        ))
          share.run(groupId, expenseId, part.memberId, part.paise, null);
      }
      db.prepare(
        "INSERT INTO settlements (group_id,sender_id,recipient_id,paise,recorded_at) VALUES (?,?,?,?,?)",
      ).run(groupId, kiran, asha, 5000, "2025-02-17T10:00:00.000Z");
      return true;
    });
    console.log(
      created
        ? "Created the fictional Goa weekend group."
        : "Sample data is already present.",
    );
  }
} finally {
  db.close();
}
