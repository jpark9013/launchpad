import { useEffect, useState } from "react";
import { keepPhoto, keptPhoto } from "./local";
import { store } from "./store";
import { photoUrl } from "./sync";

/** Makes a picture small enough to send over a bad connection, turned the right way up and without where it was taken. */
export async function shrink(file: Blob, most = 1600): Promise<Blob> {
  const from = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => { throw new Error("That picture couldn't be read. Try a JPEG or PNG."); });
  const scale = Math.min(1, most / Math.max(from.width, from.height)), canvas = document.createElement("canvas");
  (canvas.width = Math.round(from.width * scale), canvas.height = Math.round(from.height * scale));
  canvas.getContext("2d")!.drawImage(from, 0, 0, canvas.width, canvas.height);
  from.close();
  for (const quality of [0.82, 0.7, 0.5]) {
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (made && made.size < 600_000) return made;
  }
  return shrink(file, most * 0.7);
}

/** Keeps a picture and gives back the id to put in a field. It shows at once, and is sent when there's a connection. */
export async function addPhoto(file: Blob) {
  const id = crypto.randomUUID();
  await keepPhoto(id, store.space, await shrink(file), !store.wake);
  return id;
}

/** Something for an img's src: undefined while it loads, null when it can't be had. */
export function usePhoto(id: string | null | undefined) {
  const [got, setGot] = useState<{ id: string; url: string | null }>();
  useEffect(() => {
    if (!id) return;
    let url: string | null = null, gone = false;
    void keptPhoto(id).then((p) => { if (gone) return; url = p ? URL.createObjectURL(p.file) : null; setGot({ id, url: url ?? photoUrl(id) }); }, () => setGot({ id, url: photoUrl(id) }));
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return got && got.id === id ? got.url : undefined;
}
