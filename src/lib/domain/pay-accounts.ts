/**
 * Where website customers can send money before delivery. The order then waits until a staff member has checked the
 * payment (transaction ID + screenshot) and accepts it.
 */
export type PayAccount = {
  key: "ubl";
  /** payment_method stored on the payment row */
  method: "easypaisa" | "bank_transfer";
  label: string;
  logo: string;
  title?: string; // account title (shown only when known)
  number?: string; // account number, if different from the IBAN
  numberLabel?: string;
  tillId?: string;
  iban?: string;
  qr?: string;
  /** what the customer should type: the ID in the payment message */
  refLabel: string;
};

// Only the main bank is offered on the website (Easypaisa and Meezan were taken off: limits).
export const PAY_ACCOUNTS: PayAccount[] = [
  {
    key: "ubl", method: "bank_transfer", label: "UBL Bank", logo: "/pay/ubl.png",
    iban: "PK95UNIL0109000408873673",
    refLabel: "Transaction / reference ID from your bank app",
  },
];

export const payAccount = (key: string) => PAY_ACCOUNTS.find((a) => a.key === key) ?? null;
