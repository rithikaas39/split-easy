import { createHash, createHmac, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import nodemailer from "nodemailer";
import {
  ApiFailure,
  id,
  missing,
  object,
  type Notice,
  type Notifications,
} from "./api.ts";
import { InputError } from "./money.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Message = { to: string; subject: string; text: string };
type Target = { id: number; generation: string };
type Subscription = Target & {
  address: string;
  active: number;
  expires: number;
  groupId: number;
  removedAt: string | null;
};
type Outbox = {
  id: number;
  address: string;
  kind: Notice | "confirm";
  targets: string;
  token: string | null;
  attempts: number;
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(32).toString("base64url");

export function buildNotifications(
  db: DatabaseSync,
  options: {
    baseUrl: string;
    secret: string;
    send: (message: Message) => Promise<void>;
    now?: () => number;
  },
): Notifications & { deliver: () => Promise<number> } {
  const now = options.now ?? Date.now;
  const base = new URL(options.baseUrl).origin;
  const secretToken = (generation: string) =>
    createHmac("sha256", options.secret).update(generation).digest("base64url");
  const link = (kind: string, value: string) =>
    `${base}/notifications/${kind}#${value}`;
  const select = `SELECT n.member_id AS id, n.address, n.generation, n.active, n.expires_at AS expires,
    m.group_id AS groupId, m.removed_at AS removedAt FROM notification_subscriptions n JOIN members m ON m.id = n.member_id`;
  const get = (memberId: number) =>
    db.prepare(`${select} WHERE n.member_id = ?`).get(memberId) as
      Subscription | undefined;
  function queue(
    groupId: number,
    event: string,
    address: string,
    kind: Notice | "confirm",
    targets: Target[],
    confirmation?: string,
  ) {
    db.prepare(
      "INSERT INTO notification_outbox (group_id,event,address,kind,targets,token,next_at) VALUES (?,?,?,?,?,?,?)",
    ).run(
      groupId,
      event,
      address,
      kind,
      JSON.stringify(targets),
      confirmation ?? null,
      now(),
    );
  }
  let delivering = false;
  return {
    status(memberId) {
      const subscription = get(memberId);
      if (
        !subscription ||
        (!subscription.active && subscription.expires <= now())
      )
        return;
      const [local, domain] = subscription.address.split("@");
      return {
        status: subscription.active ? "active" : "pending",
        address: `${local[0]}•••@${domain[0]}•••`,
      };
    },
    enqueue(groupId, members, kind, event) {
      const recipients = new Map<string, Target[]>();
      for (const memberId of new Set(members)) {
        const subscription = get(memberId);
        if (
          !subscription?.active ||
          subscription.removedAt ||
          subscription.groupId !== groupId
        )
          continue;
        if (!recipients.has(subscription.address))
          recipients.set(subscription.address, []);
        recipients
          .get(subscription.address)!
          .push({ id: memberId, generation: subscription.generation });
      }
      for (const [address, targets] of recipients)
        queue(groupId, event, address, kind, targets);
    },
    mount(router, mutate) {
      router.post(
        "/groups/:groupId/members/:memberId/notifications",
        mutate(202, (req) => {
          const groupId = id(req.params.groupId, "groupId"),
            memberId = id(req.params.memberId, "memberId");
          const member = db
            .prepare(
              "SELECT removed_at FROM members WHERE group_id = ? AND id = ?",
            )
            .get(groupId, memberId);
          if (!member) throw missing("Member");
          if (member.removed_at)
            throw new ApiFailure(
              409,
              "member_removed",
              "Restore this member before requesting email notifications.",
            );
          const raw = object(req.body).email;
          if (
            typeof raw !== "string" ||
            raw.trim().length > 254 ||
            !/^[a-z0-9!#$%&'*+\-/=?^_`{|}~]+(?:\.[a-z0-9!#$%&'*+\-/=?^_`{|}~]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(
              raw.trim(),
            ) ||
            raw.trim().split("@")[0].length > 64
          )
            throw new InputError("email", "Enter a valid email address.");
          const address = raw.trim().toLowerCase(),
            addressHash = hash(address);
          if (get(memberId)?.active)
            throw new ApiFailure(
              409,
              "already_subscribed",
              "This member already has email notifications. Use the unsubscribe link before changing the address.",
            );
          const time = now();
          db.prepare(
            "DELETE FROM notification_requests WHERE requested_at <= ?",
          ).run(time - DAY);
          const limits = db
            .prepare(
              `SELECT count(*) AS total,
          count(*) FILTER (WHERE address_hash = ?) AS addressCount,
          count(*) FILTER (WHERE member_id = ? AND requested_at > ?) AS recentMember
          FROM notification_requests`,
            )
            .get(addressHash, memberId, time - 60_000)!;
          if (
            Number(limits.total) >= 100 ||
            Number(limits.addressCount) >= 3 ||
            Number(limits.recentMember) > 0
          )
            throw new ApiFailure(
              429,
              "notification_rate_limit",
              "Too many confirmation requests. Please try again later.",
            );
          const generation = token(),
            confirmation = token();
          db.prepare(
            `INSERT INTO notification_subscriptions (member_id,address,generation,confirm_hash,unsubscribe_hash,expires_at,active)
          VALUES (?,?,?,?,?,?,0) ON CONFLICT (member_id) DO UPDATE SET address=excluded.address, generation=excluded.generation,
          confirm_hash=excluded.confirm_hash, unsubscribe_hash=excluded.unsubscribe_hash, expires_at=excluded.expires_at`,
          ).run(
            memberId,
            address,
            generation,
            hash(confirmation),
            hash(secretToken(generation)),
            time + DAY,
          );
          db.prepare("INSERT INTO notification_requests VALUES (?,?,?)").run(
            memberId,
            addressHash,
            time,
          );
          queue(
            groupId,
            req.get("Idempotency-Key")!,
            address,
            "confirm",
            [{ id: memberId, generation }],
            confirmation,
          );
          return {};
        }),
      );
      const suppliedToken = (body: unknown) => {
        const value = object(body).token;
        if (typeof value !== "string" || !/^[\w-]{43}$/.test(value))
          throw new InputError("token", "This email link is invalid.");
        return hash(value);
      };
      router.post(
        "/notifications/confirm",
        mutate(200, (req) => {
          const subscription = db
            .prepare(`${select} WHERE n.confirm_hash = ?`)
            .get(suppliedToken(req.body)) as Subscription | undefined;
          if (
            !subscription ||
            subscription.expires <= now() ||
            subscription.removedAt
          )
            throw new ApiFailure(
              410,
              "confirmation_unavailable",
              "This confirmation link has expired, was already used, or the member was removed.",
            );
          db.prepare(
            "UPDATE notification_subscriptions SET active=1,confirm_hash=NULL WHERE member_id=?",
          ).run(subscription.id);
          return {};
        }),
      );
      router.post(
        "/notifications/unsubscribe",
        mutate(200, (req) => {
          const subscription = db
            .prepare(`${select} WHERE n.unsubscribe_hash = ?`)
            .get(suppliedToken(req.body)) as Subscription | undefined;
          if (subscription)
            db.prepare(
              "DELETE FROM notification_subscriptions WHERE address=? AND member_id IN (SELECT id FROM members WHERE group_id=?)",
            ).run(subscription.address, subscription.groupId);
          return {};
        }),
      );
    },
    async deliver() {
      if (delivering) return 0;
      delivering = true;
      let sent = 0;
      try {
        const rows = db
          .prepare(
            "SELECT id,address,kind,targets,token,attempts FROM notification_outbox WHERE next_at <= ? ORDER BY next_at,id LIMIT 20",
          )
          .all(now()) as unknown as Outbox[];
        const remove = db.prepare(
          "DELETE FROM notification_outbox WHERE id = ?",
        );
        for (const row of rows) {
          const targets = JSON.parse(row.targets) as Target[];
          const subscription = targets
            .map((target) => ({ target, subscription: get(target.id) }))
            .find(
              ({ target, subscription }) =>
                subscription &&
                subscription.generation === target.generation &&
                subscription.address === row.address &&
                !subscription.removedAt &&
                (row.kind === "confirm"
                  ? !subscription.active && subscription.expires > now()
                  : subscription.active),
            )?.subscription;
          if (!subscription) {
            remove.run(row.id);
            continue;
          }
          const stop = link(
            "unsubscribe",
            secretToken(subscription.generation),
          );
          const message =
            row.kind === "confirm"
              ? {
                  subject: "Confirm SplitEasy email notifications",
                  text: `Someone requested SplitEasy email notifications for this address. Only confirm if you want to receive them. This link expires in 24 hours.\n\n${link("confirm", row.token!)}\n\nIgnore this email if you did not request or want it. Cancel this request: ${stop}`,
                }
              : {
                  subject: `SplitEasy: ${row.kind}`,
                  text: `${row.kind} in a SplitEasy group you follow.\n\nOpen SplitEasy: ${base}/\n\nUnsubscribe this address from this group: ${stop}`,
                };
          try {
            await options.send({ to: row.address, ...message });
          } catch {
            if (row.attempts >= 5) remove.run(row.id);
            else
              db.prepare(
                "UPDATE notification_outbox SET attempts=attempts+1,next_at=? WHERE id=?",
              ).run(now() + 60_000 * 2 ** row.attempts, row.id);
            continue;
          }
          remove.run(row.id);
          sent++;
        }
      } finally {
        delivering = false;
      }
      return sent;
    },
  };
}

export function configuredMail(db: DatabaseSync) {
  const {
    SMTP_URL,
    SMTP_FROM,
    APP_BASE_URL,
    MAIL_TOKEN_SECRET,
    MAIL_DISABLED,
  } = process.env;
  if (MAIL_DISABLED === "1" || !SMTP_URL) return;
  if (
    !SMTP_FROM ||
    !APP_BASE_URL ||
    !MAIL_TOKEN_SECRET ||
    MAIL_TOKEN_SECRET.length < 32
  )
    throw new Error(
      "SMTP requires SMTP_FROM, APP_BASE_URL and a MAIL_TOKEN_SECRET of at least 32 characters.",
    );
  const smtp = new URL(SMTP_URL),
    base = new URL(APP_BASE_URL);
  if (
    !["smtp:", "smtps:"].includes(smtp.protocol) ||
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password
  )
    throw new Error("Use an SMTP URL and an HTTP(S) app base URL.");
  const transport = nodemailer.createTransport({
    url: SMTP_URL,
    requireTLS: smtp.protocol === "smtp:",
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return buildNotifications(db, {
    baseUrl: APP_BASE_URL,
    secret: MAIL_TOKEN_SECRET,
    send: async (message) => {
      await transport.sendMail({ from: SMTP_FROM, ...message });
    },
  });
}
