import type { Metadata } from "next";
import Link from "next/link";
import { Part, PlainPage } from "@/components/site/plain-page";
import { SHOP_PHONE } from "@/lib/domain/contact";

export const metadata: Metadata = {
  title: "Privacy policy | CRSP", description: "What the CRSP app and website save about you, why, and how to delete it.",
  manifest: "/site.webmanifest", robots: { index: true, follow: true }, alternates: { canonical: "https://www.crspofficial.com/privacy" },
};

export default function Privacy() {
  return (
    <PlainPage title="CRSP app and website privacy policy" intro="CRSP, Watta Khail Chowk, Mianwali, Pakistan. Last changed: 31 December 2026.">
      <Part title="What we save">
        <ul>
          <li><b>App account:</b> your name, email, phone number, birthday and password. The password is stored scrambled, so nobody can read it.</li>
          <li><b>Orders:</b> your name, phone number, WhatsApp number if you give one, what you ordered, the price, your notes and, for delivery, your address.</li>
          <li><b>Location:</b> only when you share it for a delivery, to check that we deliver to you and to find you. We do not follow your location.</li>
          <li><b>Payments:</b> if you pay before delivery on the website, the transaction number and the screenshot you send. We never ask for card numbers.</li>
          <li><b>On your own phone or computer:</b> your basket, your sign-in and, on the website, the details of your last order so you do not type them again.</li>
        </ul>
      </Part>
      <Part title="Why we use it">
        <p>To prepare and deliver your order, to call you about it, to keep your loyalty points, to keep your account safe, and to keep the shop&apos;s accounts. Your birthday is for birthday offers. We do not sell your information and we show no adverts from other companies.</p>
      </Part>
      <Part title="Who else sees it">
        <ul>
          <li>Our staff and the rider who brings your order.</li>
          <li>Resend, the company that sends our emails: your email address and the code.</li>
          <li>OpenStreetMap and Google Maps, when you share your location on the website or our rider opens it: the location.</li>
          <li>AI assistants that help the owner read the shop&apos;s records: these can include customer names and orders. Phone numbers in customer records are shortened to their last digits.</li>
          <li>The authorities, when the law requires it.</li>
        </ul>
        <p>Some of these companies keep their computers outside Pakistan. The app and website send your information over an encrypted connection.</p>
      </Part>
      <Part title="How long we keep it">
        <p>Your app account stays until you delete it. Order records stay after that, because the shop needs them for its accounts and tax.</p>
      </Part>
      <Part title="Delete your account, or ask us">
        <p>You can delete your account in the app (Account, then Delete account) or on the <Link href="/delete-account" className="font-semibold text-[#b81f1f] underline underline-offset-4">delete account page</Link>. To see or correct what we have about you, call {SHOP_PHONE}.</p>
      </Part>
      <Part title="Children">
        <p>The app is not made for children under 13. If a child made an account, call us and we will delete it.</p>
      </Part>
    </PlainPage>
  );
}
