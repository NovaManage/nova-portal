# Rent Manager Web API: what we know

This is the shared reference for every session that reads or writes Rent Manager. Read it before you call an endpoint the portal hasn't used yet, and add to it whenever you learn something by trying. Write down what was tried, in which location and on what date, so the next session doesn't have to try it again on live books.

Rent Manager's own guides (the *Quick Start* and *Overview*, version 12.2611) were given to us on Dec 29 2026. They are copyrighted and must not be copied into this public repository, so this page gives their points in our own words. The guides explain how the API works in general; they don't list each endpoint's fields. The per-endpoint help (`https://redev.api.rentmanager.com/Help/Resource/<Name>`, and `/Help/Subresource/<Name>/<Action>` for an action) lists every endpoint's URL, body and save options. It opened in the owner's Chrome on Dec 30 2026; the portal's API login doesn't give access. Ask the owner for a page from there, or ask Rent Manager API Support (ticket 2762642 is how we learned about the SSN endpoints).

## How the API works (from Rent Manager's guides)

- **Each location is its own database.** Sign-in (`POST /Authentication/AuthorizeUser`, with user name, password and LocationID) returns a token that is sent as `X-RM12Api-ApiToken`. It lasts 24 hours, or 15 minutes without use. `lib/rm-client.ts` handles this; never carry an ID from one location to another.
- **Three kinds of resource:**
  - **Collection** (`/Bills`): GET lists records; POST takes a *list* and creates them (or saves records that carry their ID); DELETE takes a list of IDs.
  - **Instance** (`/Bills/{id}`): GET reads one record; POST updates it; DELETE removes it.
  - **Action** (`/PurchaseOrders/{id}/Receive`): POST only. It does a piece of work, may take a body, and answers with a status code.
- **Partial updates:** a POST to an instance should be able to carry only the fields that change, plus `UpdateDate` exactly as it was read (concurrency is always on). A collection POST, on the other hand, acts as a full save: see the Bills facts below.
- **Query string:** `fields`, `embeds`, `filters` (`Field,op,value`, several joined by `;`), `pagenumber`/`pagesize` (at most 1,000 a page), `orderby` (partly supported; DESC is ignored in practice), `nocontent`, and `saveOptions` (for example the hard-close override after a 412).
  - Filter operators: `eq ne gt ge lt le bt ct sw ew in ni hv`, plus `gen gtn len ltn`, the "or null" versions.
  - A field you embed must also be listed in `fields`.
- **Linked data** comes back as an `ApiUri`. It is ignored on POST unless it is marked *atomic create*.
- **Status codes:**
  - 200, 201, 204, and 206 for a partial page (with `Link` and `X-Total-Results` headers).
  - 400 bad input; 401 not signed in; 403 not allowed; 404 not found, or not visible to this user.
  - 405 wrong method: a 405 on GET means the resource exists and takes POST only.
  - 409 duplicate, or the record changed since it was read.
  - 412 the request needs an override (`saveOptions`).
  - 429 rate limit (500 calls a window); 500 server error, with an ErrorModel holding `DeveloperMessage`.
- **Permissions** are the API user's own Rent Manager permissions, in that location.

## Facts learned by trying (location 3, Nova South, unless noted)

### Purchase orders
- **Create** with `POST PurchaseOrders`:
  - Body: `VendorID`, `RequestUserID` (a Rent Manager user; without it, HTTP 500 "Unable to find the specified request user"), `Description`, and `PurchaseOrderDetails` (`PropertyID`, `InventoryItemID`, `Quantity`, `Cost`, `Comment`).
  - It is created Pending. Approval shows as `ApprovedByUserID` / `ApprovedDate`, and `StatusMessage` becomes "Approved".
- **Closing:** the office's finished POs show "Fulfilled - Closed" (`IsClosed`). Linking through the API does **not** close the PO: NS69 was approved, fully received and fully billed after the link, and stayed "Fulfilled", not closed (Dec 30 2026). `POST PurchaseOrders/{id}/Close` is the documented way to close it (not tried yet).
- **What the portal does with an order** (`advanceOrder` in `lib/inventory-rm.ts`, from the purchase's Post and the two-hourly watch; owner's choices, Dec 29 2026). It reads the order first and sends only what it still needs:
  - `Approve` with `{}` while it is Pending, once a person has checked the order in Rent Manager.
  - `Receive` with `{}` once every appliance of the purchase is scanned in, and only on a Pending or Approved order. It never receives part of an order: how to receive only some lines isn't known yet.
  - `Close` (no body) once every line is received, every appliance is scanned in, and the order is linked to the purchase's own bill, after a person has checked that bill.
- **A purchase edited after posting** (`updatePosted` in `lib/inventory-rm.ts`; owner, Dec 30 2026; not tried on live books yet, so the first real edit is its test: read the order and bill back afterwards):
  - The order, only while it is Pending or Approved and nothing on it is received: each line is saved whole as read with the new quantity, cost and comment (`POST PurchaseOrders/{id}/PurchaseOrderDetails`), new lines are added in the same call, and lines that are gone are deleted (`DELETE PurchaseOrders/{id}/PurchaseOrderDetails?ids=`). A line's `BilledQuantity` is only lowered; what is left to bill is linked to the bill again with `LinkToBill`. Then the order is read back and must come to the purchase's total.
  - Once the order is received (Fulfilled), it is locked, as in the web app: only the bill changes, and the purchase page says so.
  - The bill, only while nothing is paid on it (`AmountAllocated` 0) and it isn't reversed: saved whole with `POST Bills` as read (with `ConcurrencyID`), with the new invoice number, dates, bank and lines. Then it is read back and must come to the purchase's total.
  - Once the bill is paid (`paid_at`, set by the watch from `IsFullyAllocated`), the purchase can't be edited in the portal.
- **An order closes only once every appliance is scanned in** (and it is received and linked), so an order received early in Rent Manager, like NS69, stays open until then (owner, Dec 30 2026).
- **Endpoints that exist** (GET answers 405, so they take POST):
  - `PurchaseOrders/{id}/Approve`
  - `PurchaseOrders/{id}/Receive`
  - `PurchaseOrders/{id}/Close`
  - Bodies, from the help site (Dec 30 2026; not tried here except where noted):
    - `Approve`: optional `AssignedToUserID`, `IgnoreBudgetWarning`.
    - `Receive`: optional `AssignedToUserID`, `IgnoreHardClose`, `IgnoreReconcileWarning`, `IgnoreCOGSJournalImpacted`, `CreateCOGSJournalTodaysDate`, `IgnoreQuantityReceivedUpdate`, `IgnoreModifyRentableCharge`. It has no field for a bill.
    - `Close`, `Reopen`: no body.
  - **`POST PurchaseOrders/{id}/Receive` with an empty body `{}` receives every line in full.** It set each detail's `QuantityReceived` to its `Quantity` and the PO to "Fulfilled" (NS69, Dec 29 2026, sent as a probe; the appliances hadn't arrived). Never send it to find out what it expects.
  - `Receive` only works on a Pending or Approved order. On a Fulfilled one it refuses: "Could not fulfill purchase order: The purchase order must be in the Pending or Approved state" (NS69, sent with `{"BillID": 13940}`, nothing changed). So in Rent Manager's terms, receiving is fulfilling.
  - `PurchaseOrders/{id}/Reopen` also exists (GET answers 405). It reopens a closed order.
  - A GET that answers 404 does not prove an action is missing: it also answers 404 when a required URL parameter is left out (`LinkToBill` without `billID`). Check the help site.
  - These answered 404 when tried without parameters: `Unreceive`, `UndoReceive`, `ReverseReceive`, `Unapprove`, `Cancel`, `Fulfill`, `LinkBill`, `ConvertToBill`, `CreateBills`, `ReceiveAndBill`.
- **`PurchaseOrders/{id}/Bills`** (GET) lists the PO's bills (it answers 500 "Input string was not in a correct format" when there is none). POST to it is refused (405); so is POST to `Bills/{id}/PurchaseOrder`.
- `PurchaseOrders/{id}/Bill` (GET) lists the PO's bill; it is empty when there is none. `PurchaseOrders/{id}/CreateBill` doesn't exist.

### Purchase orders, receiving and stock: the full API (help site and web app, Dec 30 2026)

Read on Dec 30 2026. Nothing was sent to Rent Manager that changes data. In our own words.

How each fact is known:
- **Help**: Rent Manager's API help site, `https://redev.api.rentmanager.com/Help`. The page is named after each fact, as a path under `/Help/`.
- **Web app**: the code of Rent Manager's own web app. It shows what their screens allow. The API may be looser or stricter.
- **Read live**: a GET in location 3 (Nova South). Check any other location separately.
- **Not tried**: nobody has sent it through our login.

#### What changes for the Inventory module

1. **`Receive` also adds stock.** It creates an inventory increase in Rent Manager for every line. NS69's mistaken receipt put 13 units ($6,486.29) into stock that hadn't arrived.
2. **`Receive` can't take lines or quantities.** To receive part of an order, save `QuantityReceived` on its lines while the order is Approved (not tried).
3. **No documented call undoes a receipt.**
4. **An order never closes itself.** PO 73's history shows a person closed it. Keep sending `Close`.
5. **An order can have several bills.** `BillID` on the order has been deprecated since Sept 1 2024. Read `PurchaseOrders/{id}/Bills`.

#### 1. Every subresource and action

Source: `Resource/PurchaseOrders` and each `Subresource/PurchaseOrders/<Name>`.

**The resource itself**

| Call | URL |
|---|---|
| List | `GET PurchaseOrders?filters=&embeds=&orderingOptions=&fields=&getOptions=&pageSize=&pageNumber=` |
| Read one | `GET PurchaseOrders/{id}?embeds=&fields=&getOptions=` |
| Save (create or update) | `POST PurchaseOrders?saveOptions=&fields=&embeds=`, body is a list of orders |
| Delete several / one | `DELETE PurchaseOrders` (list of IDs), `DELETE PurchaseOrders/{id}?deleteOptions=` |

The help lists only the collection save, not a POST to `PurchaseOrders/{id}`.

**Actions**

| Call | Body (every field optional) |
|---|---|
| `POST PurchaseOrders/{id}/Approve` | `AssignedToUserID`, `IgnoreBudgetWarning` |
| `POST PurchaseOrders/{id}/Reject` | none |
| `POST PurchaseOrders/{id}/Advance` (next workflow step) | `AssignedToUserID` |
| `POST PurchaseOrders/{id}/Reply` | `ReplyMessage` |
| `POST PurchaseOrders/{id}/Receive` | `AssignedToUserID`, `IgnoreHardClose`, `IgnoreReconcileWarning`, `IgnoreCOGSJournalImpacted`, `CreateCOGSJournalTodaysDate`, `IgnoreQuantityReceivedUpdate`, `IgnoreModifyRentableCharge` |
| `POST PurchaseOrders/{id}/Close` | none |
| `POST PurchaseOrders/{id}/Reopen` | none; for a closed order |
| `POST PurchaseOrders/{id}/LinkToBill?billID=&saveOptions=` | `Details`, `FileAttachments` |
| `DELETE PurchaseOrders/{id}/UnlinkBill?billID=` | none |

Approve, Reject, Advance, Reply, Receive, Close and Reopen also take `embeds` and `fields` in the URL and return the order. They have no `saveOptions`: their Ignore flags go in the body.

**Lines: `PurchaseOrderDetails`**

This is only a subresource of an order. `/Help/Resource/PurchaseOrderDetails` does not exist.

| Call | URL |
|---|---|
| List | `GET PurchaseOrders/{id}/PurchaseOrderDetails?filters=&embeds=&orderingOptions=&fields=&getOptions=` |
| Read one | `GET PurchaseOrders/{id}/PurchaseOrderDetails?itemID={detail ID}&embeds=&fields=&getOptions=` |
| Add or update | `POST PurchaseOrders/{id}/PurchaseOrderDetails?saveOptions=&fields=&embeds=`, body is a list of lines |
| Delete | `DELETE PurchaseOrders/{id}/PurchaseOrderDetails?ids=&deleteOptions=` |

- Lines have no subresources or actions of their own. Embeds: `InventoryItem`, `Job`, `Property` (and its addresses), `Unit`, `CreateUser`, `UpdateUser`.
- Fields not marked read-only: `PropertyID`, `UnitID`, `JobID`, `InventoryItemID`, `IsInventory`, `Quantity`, `BilledQuantity`, `QuantityReceived`, `Cost`, `Comment`, `IsTaxable`, `IsNote`, `SortOrder`.
- Read-only: `Total`, `QuantityRemaining`, `CostRemaining`.

**Other subresources**

- One record, GET only: `Account`, `ApprovedByUser`, `AssignedToUser`, `CreateUser`, `UpdateUser`, `RequestUser`, `Vendor`, `Tenant`, `Owner`, `Prospect`, `Estimate`, `Invoice`, `ServiceManagerIssue`, `PurchaseOrderWorkFlow`.
- Lists, GET only: `Bills`, `History`, `PurchaseOrderAssignUserHistory`.
- `HistoryNotes`: GET and DELETE under the order; the save is `POST PurchaseOrders/HistoryNotes` (no order ID in the URL).
- `HistorySystemNotes`: GET, POST and DELETE. A GET is the easiest way to see who approved, fulfilled or closed an order, and when.
- `Bill`: GET, POST and DELETE, all deprecated since Sept 1 2024. Its DELETE deletes the bill itself, not the link. Don't use it.
- `GET PurchaseOrders/GetNextPurchaseOrderNumber`; `GET PurchaseOrders/QuickSearch?searchText=`; `Search` (GET and POST); `POST PurchaseOrders/GetByPost` (by its name, a read sent as a POST).

**`saveOptions`** (`Name,true`, joined by `;`; all default to false)

| Option | Saving an order | Saving lines |
|---|---|---|
| `AutomaticallyAssignPONumber` | yes | no |
| `IgnoreModifyRentableCharge` | no | yes |
| `CreateCOGSJournalTodaysDate`, `IgnoreBudgetWarning`, `IgnoreCOGSJournalImpacted`, `IgnoreHardClose`, `IgnoreReconcileWarning` | yes | yes |
| `IgnorePurchaseOrderStatusResetWarning`, `IgnorePurchaseOrderWorkFlowAssignmentWarning`, `IgnorePurchaseOrderWorkFlowChangeWarning` | yes | yes |

Send one only after Rent Manager asks for it and a person agrees.

#### 2. Receiving part of an order

- `Receive` has no field for lines or quantities (help: `Model/PurchaseOrderReceiveModel/PurchaseOrders-Receive-Save`).
- How the web app does it:
  1. While the order is **Approved**, not Fulfilled or closed, the Received column can be edited. Saving the order saves each line's `QuantityReceived`.
  2. It then asks whether to mark the order fulfilled. "No" leaves it open to receive more.
  3. "Yes" calls `Receive` with `IgnoreQuantityReceivedUpdate: true`, so the quantities typed in are kept. The plain Receive button sends `false`.
  4. If some units are missing, it warns that nothing more can be received afterwards.
- **Tried on live books, location 3, Dec 30 2026** (owner's request): a test order NS70 (ID 75) of 2 units of item 61 at $0.01, created by the portal's user, approved with `Approve {}`, then deleted. It works as below:
  1. At each scan: `POST PurchaseOrders/{id}/PurchaseOrderDetails` with the whole line as read and the new **running total** in `QuantityReceived`.
     - **Each save adds stock straight away, for the difference only**: 1 received made one increase of 1 ("Received through Purchase Order NS70"); then 2 received made a second increase of 1, not 2.
     - The order **stays Approved** after each save, so more can be received and its lines can still be changed.
  2. When everything is in: `POST PurchaseOrders/{id}/Receive` with `{"IgnoreQuantityReceivedUpdate": true}`.
     - The order turns Fulfilled with the quantities kept, and **no stock is added a second time** (still the two increases of 1).
  - No journal entries were made by any of these steps.
  - **Deleting the order** (`DELETE PurchaseOrders/{id}`, even once Fulfilled, with no bill linked) **also deleted its stock increases.** `DELETE InventoryItems/{itemID}/Increases/{id}` answered 404: an increase isn't deleted on its own path.
- So the portal can receive scan by scan: save the running total at each scan, and send Receive with `IgnoreQuantityReceivedUpdate: true` after the last one. Never send `Receive {}` for a short order, because it receives every line in full. **The portal does this** (`advanceOrder` in `lib/inventory-rm.ts`, Dec 30 2026):
  - Right after each scan (`after()` in `receiveAppliance` and an install straight from the order), and from the two-hourly watch, the order's lines are read and each is saved whole with its count of what has arrived (`receiptLines`). Appliances count by their scans; other stock counts in full, since the portal counts it in stock when the purchase is saved. A count is never lowered.
  - Once every appliance is in, every line is saved in full and Receive is sent with `{"IgnoreQuantityReceivedUpdate": true}`.
  - Each line save carries the line's `ConcurrencyID` as read, so two scans at once can't save an older count over a newer one; the refused one is saved by the next scan or the watch.
  - Once anything on an order is received, an edit of the purchase changes only its bill (`updatePosted`).
- All 65 closed orders in location 3 were received and billed in full, so there is no partial receipt to copy (read live).

#### 3. Undoing a receipt

- **The help lists no action for it.** `Reopen` is described only for a closed order, and NS69 is not closed.
- The web app warns that fulfilling can't be undone, and it locks a Fulfilled order.
- What a receipt leaves behind (read live, NS69): status Fulfilled, each line's `QuantityReceived`, and one inventory increase per line with the note "Received through Purchase Order NS69".

| Item | Increase ID (units) |
|---|---|
| 61, 14 CF fridge | 128 (4), 129 (1) |
| 68, 8.6 CF fridge | 130 (1), 131 (1) |
| 58, stove 30" electric | 132 (1) |
| 62, stove 30" gas | 133 (2) |
| 57, stove 20" electric | 134 (2), 135 (1) |

- Calls that might undo parts of it, **none tried**:
  - Save the lines with `QuantityReceived` 0. The help doesn't mark the field read-only, but doesn't say whether a Fulfilled order accepts it or whether the stock goes with it.
  - `DELETE InventoryItems/{itemID}/Increases?ids=` removes stock entries. It may leave `QuantityReceived` and the status as they are.
  - Save the order with a different `PurchaseOrderStatusID`. It isn't marked read-only either. `IgnorePurchaseOrderStatusResetWarning` belongs to a warning the web app titles "Workflow Reset", so it may only concern workflows.
- **NS69: the safest choice is to leave it.** If all 13 appliances arrive as ordered, the receipt and the stock become right by themselves. Don't send `Receive` for it again; record the scans in the portal only. If some never arrive, ask Rent Manager API Support before trying any of the calls above.
- Until they arrive, Rent Manager's stock in location 3 is 13 units too high.

#### 4. Editing an order

| Status | In the web app |
|---|---|
| Pending | Editable; with a workflow that has approvers, it needs "Edit approved purchase orders" |
| Approved | Editable with the permission "Edit approved purchase orders" |
| Fulfilled, or closed | Locked: items, quantities and costs can't be changed |

- **How:** `POST PurchaseOrders/{id}/PurchaseOrderDetails` for lines, or the collection save `POST PurchaseOrders` for the whole order. The order has no `ConcurrencyID` in the help, only `UpdateDate`. Whether a line save may be partial is not stated: send the whole line. Not tried.
- **A linked bill does not have to be unlinked first** in the web app. It warns that the bill won't be updated with the change, and it warns when a line's billed quantity is above its quantity. So the portal has to change the bill itself.
- Whether the API applies the same lock to a Fulfilled order is not stated. Treat it as locked.
- Our API user in location 3 has the permissions to add, edit and delete orders, approve, fulfill, edit approved orders, and act for the assigned workflow user (read live).

#### 5. Editing a bill that is linked to an order

- The help names no rule against it. `POST Bills` has the save option `IgnoreAmountExceedsPurchaseOrderTotalWarning` (`Model/BillSaveOptions/Bills-Save`).
- The rule behind it: Rent Manager warns when the **total of all bills linked to the order** is more than the order's total. A person can say yes in the web app; the API equivalent is the save option.
- The web app has a similar warning when **paying** a bill that goes over its order.
- Not stated: whether changing a bill's amount changes the order's `BilledQuantity`. After an edit, read both back.
- Another session reported that a bill with a payment on it can't be edited (location 17, Dec 2026). Not checked in location 3.
- There is a second link call, `POST Bills/{id}/LinkToPurchaseOrder?purchaseOrderID=`. It takes no quantities, so prefer `LinkToBill`. Not tried.

#### 6. Telling whether a bill is paid

- **`IsFullyAllocated` is the right field.** `AmountAllocated` is how much has been applied so far. Open amount = `Amount` minus `AmountAllocated`, which is also how the web app works it out.
- `AmountPaid`, `Balance` and `IsPaid` don't exist on a bill: they are not in the help, and Rent Manager dropped them when asked for (read live).
- Read live: bill 13836 has 8,371.87 of 8,371.87 allocated, true. Bill 13940 has 0 of 6,486.29, false.
- Part paid: `AmountAllocated` above 0 with `IsFullyAllocated` false.
- Ignore a bill that has a `ReversalDate`.
- Allocated can also mean covered by a vendor credit. For the check itself, embed `BillDetails.CheckDetails.Check`; for credits, `BillDetails.VendorCreditDetails`.
- `IsApproved` is about approving the bill, not paying it.

#### 7. Approve

- **An empty body fits the help**: neither field is marked required. The help doesn't say outright that `{}` approves. NS69 was approved by a person, so these notes hold no proof of an API approval yet; read back `ApprovedByUserID` and the status.
- The web app sends only `AssignedToUserID`, the next user in a workflow.
- What can stop it:
  - **Permission**: "Approve purchase orders". Our API user has it in location 3 (read live).
  - **Budget**: a budget-exceeded error. The web app offers to continue only when Rent Manager says the user may override it; the API equivalent is `IgnoreBudgetWarning: true` in the body. Ask a person first.
  - **Workflow**: approval limits (`MaxApprovalAmount`) are set per user on a PO workflow, not on the user. They matter only for an order that has a workflow.
- Location 3 has one workflow, `<New PO Workflow>`. It has a single Fulfill step (user 71) and no approver. The seven appliance items used on NS68 and NS69 are not tied to a workflow (read live). An inventory item can carry a `PurchaseOrderWorkFlowID`, so check any new item.

### Bills
- **Create** with `POST Bills`:
  - `AccountType: 'Vendor'` is required. Without it you get HTTP 500 "Can't post to this account type".
  - `Reference` is the bill's **invoice number** field.
  - Also: `AccountID`, `TransactionDate`, `PostDate`, `DueDate`, `Comment`, optional `BankID`, and `BillDetails` (`PropertyID`, `GLAccountID`, `Amount`, `Comment`, `SortOrder`).
- **Linking to a PO:**
  - A bill the office makes from a PO shows `PurchaseOrderID` on the bill and `BillID` on the PO (Bill 13836 ↔ PO 73). The order's `BillID` is deprecated (an order can have several bills): read `PurchaseOrders/{id}/Bills`, as the portal does (`linkedBills` in `lib/inventory-rm.ts`).
  - **`PurchaseOrderID` sent when the bill is created is ignored** (Bill 13940, Dec 29 2026: it saved as -1). It is also ignored on a full save of the bill, and the PO's `BillID` is ignored on a full save of the PO: both are read-only.
  - **Link an existing bill:** `POST PurchaseOrders/{PurchaseOrderID}/LinkToBill?billID={bill ID}`
    - Body: `{"Details": [{"PurchaseOrderDetailID": 138, "BillingQuantity": 4}, ...]}`, one entry per PO line this bill covers. `FileAttachments` is optional.
    - `BillingQuantity` is the quantity billed, not dollars. It fills the line's `BilledQuantity`.
    - Optional `saveOptions` in the URL (`Name,true`, joined by `;`): `IgnoreAmountExceedsPurchaseOrderTotalWarning`, `IgnoreHardClose`, `IgnoreReconcileWarning`, `IgnoreCOGSJournalImpacted`, `CreateCOGSJournalTodaysDate`. Send one only after Rent Manager asks for it and a person agrees.
    - Rent Manager refuses a bill that is already linked to a different PO.
  - **Unlink:** `DELETE PurchaseOrders/{PurchaseOrderID}/UnlinkBill?billID={bill ID}`.
  - Source: the help site, and the web app's own code, which makes the same call with the same body (Dec 30 2026). In location 3 a GET to `PurchaseOrders/74/LinkToBill?billID=13940` answered 405, so the endpoint is there for our login.
  - **Tested on live books, location 3, Dec 30 2026 (owner approved):** `POST PurchaseOrders/74/LinkToBill?billID=13940` with all 8 lines (13 units) and no `saveOptions` answered 204 with no body. Read back: the bill's `PurchaseOrderID` is 74, the PO's `BillID` is 13940, every line's `BilledQuantity` equals its `Quantity`, and `PurchaseOrders/74/Bills` lists the bill. The bill's own amounts, lines, `ConcurrencyID` and `UpdateDate` did not change. `UnlinkBill` has not been tried.
  - The portal links each vendor bill to its order right after posting it (`linkBill` in `lib/inventory-rm.ts`): it reads the order first, sends each line's units still to bill, and never re-links an order tied to another bill.
- **`GET Bills/{id}` can answer 404** for a bill that exists (13940). Read a single bill with `GET Bills?filters=ID,eq,{id}`.
- **Changing one field of a bill:** a collection POST with an ID (`POST Bills` with `[{ID, ...}]`) is a full save, not a partial one.
  - It refused "A valid bill date must be set" when sent with only a few fields, and it would replace whatever you leave out.
  - It worked when sent with the whole record as read (every field, each detail with its `BillDetailID`) plus the record's `ConcurrencyID`. Without `ConcurrencyID` it answers "Unable to update the record. Reload the data". This is how bill 13940's `Reference` was set (Dec 29 2026).
- **Reading a whole record:** a plain GET leaves out fields holding their default (-1, empty, false). Name them in `fields` to see them, for example `PurchaseOrderID` on a bill or `BillID` on a PO. A name Rent Manager doesn't know is dropped without an error, which makes `fields` a safe way to test whether a field exists. An unknown `embeds` name answers 404 "The given key was not present in the dictionary".
- **Files:**
  - `POST Bills/{id}/UploadAttachment` (multipart, field `file`) attaches a file; the uploaded file name becomes its name in Rent Manager.
  - `GET Bills/{id}/Attachments` lists them, each with a `File.DownloadURL`.

### Other endpoints the portal relies on
- SSN: `GET Contacts/{ContactID}/RetrieveUnmaskedSSN` (CLAUDE.md, and ARCHITECTURE.md "SSN and date of birth for the attorney").
- Writing one: `POST Contacts/{ContactID}/UpdateSSN`, a JSON string body (`"123-45-6789"`), 204 No Content (Rent Manager API Support, ticket 2762642). Leasing uses it when a prospect moves to another location (Dec 30 2026), then reads `Contacts/{ContactID}` back: `FederalTaxID` shows the last four of what was saved.
- A history note's files: `embeds=HistoryAttachments.File` (CLAUDE.md; `lib/rm-history-files.ts`).
- Inventory items: `POST InventoryItems` (`lib/inventory-office.ts`, `addApplianceItem`).
- What the portal may write at all is the allowlist in `lib/rm-client.ts`.
