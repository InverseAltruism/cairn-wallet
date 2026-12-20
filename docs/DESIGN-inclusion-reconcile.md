# Design note: the inclusion reconcile for sent transactions

Status: built, 2026-10-22. Moved out of AGENTS.md; the code is `src/core/inclusion.ts` (the verdicts and constants)
and `TxHistory.pendingMerge` in `src/core/history.ts`; the test is `test/inclusion-chain.test.mjs`. The user-facing
account of the markers is in `SECURITY.md`, "What the wallet trusts the RPC for".

## What it settles

Every open history row is settled from chain state, not the clock. An open row is a merge not yet confirmed, a
payment whose submit was answered and that is not yet seen mined (its row keeps its inputs from that answer on), or a
`maybe: true` row (a submit whose outcome was ambiguous). The reconcile submits nothing and writes only its own
bookkeeping fields on the row.

- Included: the txid is in the caller's utxo set, the node reports it mined, or it is in the mined utxo set. The row
  drops `maybe`, `stuck` and `gone`; a merge also latches `confirmed`, because the next step spends its output. A
  payment gets `confirmed` too and stays open, watched, until it lies `INCLUSION_NOTICE_BLOCKS` (10) deep, counted from
  `minedAt`: the height the main host's "mined" names, else the main host's tip when it was first seen mined (0 until a
  main pass stamps it). A reorganisation may take it out until then. A
  watched payment is settled each pass by its change in the caller's coin set with no status read, else by one status
  read a block of the main host (`chkTip`, test/inclusion-chain.test.mjs (10j)); while only another server answers it
  is read at each refresh, at most `INCLUSION_READS_MAX` rows. The watch ends on a reading at ten deep or more (its change in the main host's coin set, or a status
  read that it is mined), not on the tip's advance alone, so a payment taken out while the popup was closed is read when
  the popup is next opened (test/inclusion-chain.test.mjs (10f)). Two readings of the main host
  at two tips that it is not mined (held in its pool, or unknown after a complete look), under the gates `gone` has
  (the main host's pass, heights allowed by `tiphigh.ts`), take `confirmed` off again (`unminedTip`, then
  `inclusion.ts` `unminedStep`), and from there the notice and `gone` apply as to any payment not mined; a "mined" in
  between undoes the first reading. Nothing is sent again (test/inclusion-chain.test.mjs (10)). A
  `maybe` row is included only on the main host's word: a utxo set or a "mined" from the second host leaves it open,
  unless the light client proves the txid in the verified block at the height that host names
  (test/history-host-marks.test.mjs).
- `gone`: one of the row's kept inputs (up to `INCLUSION_INPUTS_KEPT`, 8) is missing from the mined utxo set
  (`/utxos-all`) while the tx is not mined, at two different tips of the main host: a pass whose tip came from the
  second host sets no `gone` (test/history-host-marks.test.mjs section 2). Any later reading that disagrees clears
  it. It also needs the RPC's status read to be `definite` (behind the Cairn proxy: both node backends' mempool reads
  complete); without it the row keeps the `stuck` notice. A `gone` row is read again once per
  `INCLUSION_GONE_READ_INTERVAL` (100) blocks, so a later "mined" still undoes it. A mined set the node cut at its
  bound (node 0.1.17 `--utxos-bound`, the largest coins first, `truncated: true`) gives no `gone` step: an input below
  the cut is missing without being spent. It still proves a listed txid included (test/inclusion-chain.test.mjs 6t).
- `stuck`: the standing notice, set `INCLUSION_NOTICE_BLOCKS` (10) blocks past the later of `subTip` and `claimTip`,
  the tip at which a host last reported the row included and the wallet could not prove it (stored on the row, so a
  refresh that reads nothing new or a failed read keeps it; test/history-host-marks.test.mjs section 4). `subTip` is the tip at the
  row's first reconcile, not at submit: a popup send is first reconciled at the popup's balance refresh after the
  send, a dApp send when the popup next opens. An answered payment gets the same notice, and shows it in Activity: one
  the servers accepted and later dropped is otherwise a plain "Sent" (test/inclusion-chain.test.mjs (9)).

An answered payment's status is read only from `INCLUSION_NOTICE_BLOCKS` past its `subTip`: before that a reading
could raise nothing. Its change in the caller's coin set settles a mined one with no status read; a payment with no
change costs one status read at the tenth block, and one more at the next block when that reading found it under ten
deep. Seen mined, it costs one tip read a refresh until a reading finds it ten deep (and a status read a block while its
change is not in the coin set), and no request from then on.

## Cost per refresh

One tip read, at most `INCLUSION_READS_MAX` (8) status reads (newest rows first, one per row per block, tracked in
`chkTip`), and the mined utxo set once when a status came back unknown. No tip means no chain-derived step that pass.
The reads run outside the history write chain, so a hung RPC cannot park a send's own history write; the chained step
re-reads the rows before writing.

## Callers

`pendingMerge` is popup-only: it is not in `DAPP_METHODS` (`src/worker/broker.ts`). The popup calls it from its balance
refresh (`src/popup/popup.ts`).
