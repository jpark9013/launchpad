"use client";

import { type FormEvent, useEffect, useState } from "react";
import { add, between, change, type Row } from "@/data/store";
import { Button, Field, Input } from "@/ui/controls";
import { Sheet } from "@/ui/sheet";

export function SectionSheet({ of, last, close }: { of: Row<"section"> | "new" | null; last?: number; close: () => void }) {
  const [name, setName] = useState(""), [tried, setTried] = useState(false);
  useEffect(() => { if (of) (setName(of === "new" ? "" : of.name), setTried(false)); }, [of]);
  const keep = (e: FormEvent) => {
    (e.preventDefault(), setTried(true));
    if (!name.trim()) return;
    (of === "new" ? add("section", { name, place: between(last) }) : of && change(of, { name }), close());
  };
  return (
    <Sheet open={Boolean(of)} close={close} title={of === "new" ? "New section" : "Rename section"} footer={<Button look="main" type="submit" form="section">{of === "new" ? "Add section" : "Save"}</Button>}>
      <form id="section" onSubmit={keep}><Field label="Name" wrong={tried && !name.trim() ? "Give it a name." : undefined}>{(p) => <Input {...p} autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field></form>
    </Sheet>
  );
}
