import { useId, useState } from "react";
import type { Expense, Member, Payment, Split } from "../shared/types.ts";
import { decimalText, Field, Form, money, today, type FormApi } from "./ui.tsx";

export function NameForm({
  api,
  initial = "",
  label,
  submit,
  close,
}: {
  api: FormApi;
  initial?: string;
  label: string;
  submit: (name: string) => void;
  close: () => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <Form api={api} label={label} close={close} submit={() => submit(name)}>
      <Field label="Name" error={api.issue("name")}>
        {(props) => (
          <input
            {...props}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter a name"
            required
            data-initial-focus
          />
        )}
      </Field>
    </Form>
  );
}

export function ExpenseForm({
  api,
  expense,
  members,
  path,
  close,
}: {
  api: FormApi;
  expense?: Expense;
  members: Member[];
  path: string;
  close: () => void;
}) {
  const historic = new Set(expense?.shares.map((s) => s.memberId));
  const active = members.filter((m) => !m.removedAt);
  const eligible = members.filter((m) => !m.removedAt || historic.has(m.id));
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(
    expense ? decimalText(expense.paise) : "",
  );
  const [date, setDate] = useState(expense?.date ?? today());
  const [payer, setPayer] = useState(
    String(expense?.payerId ?? active[0]?.id ?? ""),
  );
  const [split, setSplit] = useState<Split>(expense?.split ?? "equal");
  const [selected, setSelected] = useState(
    new Set(
      expense ? expense.shares.map((s) => s.memberId) : active.map((m) => m.id),
    ),
  );
  const [exact, setExact] = useState<Record<number, string>>(
    Object.fromEntries(
      (expense?.shares ?? []).map((s) => [s.memberId, decimalText(s.paise)]),
    ),
  );
  const [percent, setPercent] = useState<Record<number, string>>(
    Object.fromEntries(
      (expense?.shares ?? [])
        .filter((s) => s.basis !== null)
        .map((s) => [s.memberId, decimalText(s.basis!)]),
    ),
  );
  const participantsError = useId();
  const values = split === "exact" ? exact : percent;
  const update = split === "exact" ? setExact : setPercent;
  return (
    <Form
      api={api}
      label={expense ? "Save expense" : "Add expense"}
      close={close}
      submit={() =>
        api.send({
          method: expense ? "PATCH" : "POST",
          path: expense ? `${path}/${expense.id}` : path,
          body: {
            description,
            amount,
            date,
            payerId: payer,
            split,
            participants: [...selected].map((memberId) => ({
              memberId,
              ...(split === "equal" ? {} : { value: values[memberId] ?? "" }),
            })),
          },
        })
      }
    >
      <Field label="Description" error={api.issue("description")}>
        {(props) => (
          <input
            {...props}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Dinner with friends"
            required
            data-initial-focus
          />
        )}
      </Field>
      <div className="form-row">
        <Field label="Amount (₹)" error={api.issue("amount")}>
          {(props) => (
            <input
              {...props}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              required
            />
          )}
        </Field>
        <Field label="Date" error={api.issue("date")}>
          {(props) => (
            <input
              {...props}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          )}
        </Field>
      </div>
      <Field label="Paid by" error={api.issue("payerId")}>
        {(props) => (
          <select
            {...props}
            value={payer}
            onChange={(e) => setPayer(e.target.value)}
          >
            <option value="">Choose a payer</option>
            {members
              .filter((m) => !m.removedAt || m.id === expense?.payerId)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.removedAt ? " (removed)" : ""}
                </option>
              ))}
          </select>
        )}
      </Field>
      <Field label="Split type" error={api.issue("split")}>
        {(props) => (
          <select
            {...props}
            value={split}
            onChange={(e) => setSplit(e.target.value as Split)}
          >
            <option value="equal">Split equally</option>
            <option value="exact">Exact amounts</option>
            <option value="percentage">Percentages</option>
          </select>
        )}
      </Field>
      <fieldset
        className="participants"
        aria-describedby={
          api.issue("participants") ? participantsError : undefined
        }
      >
        <legend>Participants</legend>
        {eligible.map((m) => (
          <div key={m.id} className="participant">
            <label>
              <input
                type="checkbox"
                checked={selected.has(m.id)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(m.id);
                  else next.delete(m.id);
                  setSelected(next);
                }}
              />
              {m.name}
              {m.removedAt && " (removed)"}
            </label>
            {split !== "equal" && selected.has(m.id) && (
              <input
                inputMode="decimal"
                aria-label={`${m.name} ${split === "exact" ? "share in rupees" : "percentage"}`}
                aria-describedby={
                  api.issue("participants") ? participantsError : undefined
                }
                placeholder={split === "exact" ? "₹0.00" : "0.00%"}
                value={values[m.id] ?? ""}
                onChange={(e) => update({ ...values, [m.id]: e.target.value })}
              />
            )}
          </div>
        ))}
        {api.issue("participants") && (
          <span role="alert" className="field-error" id={participantsError}>
            {api.issue("participants")}
          </span>
        )}
      </fieldset>
    </Form>
  );
}

export function PaymentForm({
  api,
  members,
  path,
  initial,
  close,
}: {
  api: FormApi;
  members: Member[];
  path: string;
  initial?: Payment;
  close: () => void;
}) {
  const debtors = members.filter((m) => !m.removedAt && BigInt(m.balance) < 0n);
  const creditors = members.filter(
    (m) => !m.removedAt && BigInt(m.balance) > 0n,
  );
  const [from, setFrom] = useState(
    String(initial?.from ?? debtors[0]?.id ?? ""),
  );
  const [to, setTo] = useState(String(initial?.to ?? creditors[0]?.id ?? ""));
  const [amount, setAmount] = useState(
    initial ? decimalText(initial.paise) : "",
  );
  return (
    <Form
      api={api}
      label="Record payment"
      close={close}
      submit={() =>
        api.send({ method: "POST", path, body: { from, to, amount } })
      }
    >
      <p className="form-note">
        Record money that was already paid. SplitEasy does not move money.
      </p>
      <Field label="Paid by" error={api.issue("from")}>
        {(props) => (
          <select
            {...props}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            data-initial-focus
          >
            <option value="">Choose who paid</option>
            {debtors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} (owes {money(-BigInt(m.balance) + "")})
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Paid to" error={api.issue("to")}>
        {(props) => (
          <select {...props} value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose who received it</option>
            {creditors.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} (is owed {money(m.balance)})
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Amount (₹)" error={api.issue("amount")}>
        {(props) => (
          <input
            {...props}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            required
          />
        )}
      </Field>
    </Form>
  );
}

export function EmailForm({
  api,
  path,
  close,
}: {
  api: FormApi;
  path: string;
  close: () => void;
}) {
  const [email, setEmail] = useState("");
  return (
    <Form
      api={api}
      label="Send confirmation"
      close={close}
      submit={() => api.send({ method: "POST", path, body: { email } })}
    >
      <p className="form-note">
        Notifications start only after the recipient confirms their email
        address. Use an address you control or have permission to enter.
      </p>
      <Field label="Email address" error={api.issue("email")}>
        {(props) => (
          <input
            {...props}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            required
            data-initial-focus
          />
        )}
      </Field>
    </Form>
  );
}
