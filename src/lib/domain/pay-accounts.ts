/**
 * Where website customers can send money before delivery. The order then waits until a staff member has checked the
 * payment (transaction ID + screenshot) and accepts it.
 */
export type PayAccount = {
  key: "easypaisa" | "meezan";
  /** payment_method stored on the payment row */
  method: "easypaisa" | "bank_transfer";
  label: string;
  logo: string;
  title: string; // account title
  number: string; // what the customer sends to
  numberLabel: string;
  tillId?: string;
  iban?: string;
  qr?: string;
  /** what the customer should type: the ID in the payment message */
  refLabel: string;
};

export const PAY_ACCOUNTS: PayAccount[] = [
  {
    key: "easypaisa", method: "easypaisa", label: "Easypaisa", logo: "/pay/easypaisa.png",
    title: "Muhammad Shoaib", number: "0315 5839555", numberLabel: "Easypaisa account", tillId: "999574303", qr: "/pay/easypaisa-qr.png",
    refLabel: "Transaction ID (TID) from your Easypaisa message",
  },
  {
    key: "meezan", method: "bank_transfer", label: "Meezan Bank", logo: "/pay/meezan.png",
    title: "CRSP", number: "80010116705076", numberLabel: "Meezan Bank account number (Mianwali Branch)", iban: "PK40MEZN0080010116705076",
    refLabel: "Transaction / reference ID from your bank app",
  },
];

export const payAccount = (key: string) => PAY_ACCOUNTS.find((a) => a.key === key) ?? null;
