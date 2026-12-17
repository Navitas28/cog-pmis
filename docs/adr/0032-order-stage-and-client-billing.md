# ADR 0032 - Order stage and client billing, recorded by staff, without bidding

Date: 2026-12-15.
Status: accepted.

## Context

The product handled the sell side only as far as running bills and receipts, and the buy side not at all: no purchase request, no order to a vendor, no vendor invoice or payment.
The product needs an Order stage (purchase request to vendor payment) and client billing (proposal to payment).
Our vendors do not bid in the product and do not sign in: the company negotiates outside it and records the outcome.

## Decision

- **Staff record everything.** Vendor proposals, orders, invoices, payments and the customer's decisions and payments are entered by company staff.
  No vendor or customer portal, no new identity type.
- **No bidding.** RFQ (invitations, vendor rates, comparison, award) is not built.
  A vendor proposal is a single offer a vendor sent, approved through the approval engine.
- **Orders sit on a downstream contract.**
  The `contracts.direction = 'downstream'` row, unused until now, is created for a vendor on its first order in a project.
  Order lines point to a BOQ item or carry a cost code, and an order against a purchase request cannot exceed the approved quantity.
- **Three-way match as a flag.** An invoice may not bill more than ordered; billing more than was received or executed marks the invoice `short` for the approver.
- **Approvals through the engine** for purchase requests, vendor proposals, orders, invoices, payments, expenses and client proposals (ADR 0011), each with a module in the role editor.
- **Credit notes reduce what is paid.** An order's approved credit notes come off its invoices, oldest first, as far as payment has not already been asked for; payment requests stay within the rest, and recording a payment checks again that the order is not overpaid.
- **Money out is a cash record.** Entering a vendor payment or expense payment inserts a `cash_transactions` row (`out`, `paid`) linked to it, so the cash flow and money position read real payments.
- **Client invoices come from certified bills.** One live invoice per bill, taxable value the bill's certified amount this time, tax added.
  It is dated between the certification and today, and is due when its bill is: credit days run from certification (ADR 0013).
  Payment against the invoice settles the bill first and the tax after.
  A receipt recorded on the running bill counts toward its invoice too, so the invoice never asks for money already received.
  A wrong receipt is never edited or deleted: a negative entry pointing at it (`cash_transactions.reversal_of`, at most one per entry) takes it back, with a reason.
  A negative bill is deducted from the next certified bills by a pair of entries adding up to nothing (`cash_transactions.set_off_bill_id`), so bill amounts stay as certified.
  It takes no invoice; credit notes are not issued yet.
  Retention received back is one amount recorded on the project and spread over the certified bills it is held on, completion tranches first (`cash_transactions.retention_bill_id`); it settles no bill's net payable.
  A certification recorded by mistake is undone only on the latest bill, with a reason, once it has no live invoice and no money against it; its set-offs are cancelled by opposite entries and the old certificate stays in the audit log (this relaxes ADR 0013, where certified was final).
  The running bill is not replaced.
- **Money fields use existing sensitivity tags:** buy side `cost`, sell side `contract_money`; lines are redacted per field so site roles still see quantities.
- **Numbers are per project** (PR-001, PO-001, VI-001), taken under an advisory lock.

## Consequences

- Seventeen tables and three columns on `cash_transactions` (migration `0001_order_and_client_billing`).
- One project screen for the stage, Order, with records opening in modals and linked from approvals, notifications and comments.
- Invoices and payments from the client are on each running bill's page (changed 16 December 2026: two billing screens confused users).
  Proposals and client orders stay as an optional screen off the menu, reached from the links to their records.
- A vendor portal, inventory, bank files and tax breakups are left out on purpose; see shortcuts 130 to 137.
