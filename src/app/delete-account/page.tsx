import type { Metadata } from "next";
import { Part, PlainPage } from "@/components/site/plain-page";
import { SHOP_PHONE } from "@/lib/domain/contact";
import { DeleteForm } from "./form";

export const metadata: Metadata = {
  title: "Delete your account | CRSP", description: "Delete your CRSP app account.",
  manifest: "/site.webmanifest", robots: { index: true, follow: true }, alternates: { canonical: "https://www.crspofficial.com/delete-account" },
};

export default function DeleteAccount() {
  return (
    <PlainPage title="Delete your CRSP account" intro="Enter the email of your CRSP app account. We send a code to it, so that only you can delete the account.">
      <DeleteForm />
      <Part title="What is deleted">
        <p>Your account: name, email, phone number, birthday, password and the list of your orders in the app. This happens at once and cannot be undone.</p>
      </Part>
      <Part title="What we keep">
        <p>The shop&apos;s own order records, with the name, phone number and address given for each order, and loyalty points linked to that phone number. We need the order records for our accounts and tax. Questions? Call {SHOP_PHONE}.</p>
      </Part>
    </PlainPage>
  );
}
