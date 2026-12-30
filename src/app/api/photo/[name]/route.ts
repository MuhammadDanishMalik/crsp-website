import { PHOTO_NAME, readPhoto, siteLook } from "@/lib/queries/site-look";

const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

/** Item photos for everybody: only those that are on the website now. Everything else in the same folder (payment slips, bills) stays private. */
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (!PHOTO_NAME.test(name) || !Object.values((await siteLook()).photos).includes(`/api/photo/${name}`)) return new Response("Not found", { status: 404 });
  try {
    return new Response(new Uint8Array(await readPhoto(name)), { headers: { "content-type": MIME[name.split(".")[1]], "x-content-type-options": "nosniff", "cache-control": "public, max-age=604800, immutable" } }); // a new photo has a new name
  } catch { return new Response("Not found", { status: 404 }); }
}
