"use client";

import { useMemo, useState } from "react";
import { ScriptInput } from "@/components/ScriptInput";
import { Teleprompter } from "@/components/Teleprompter";
import { tokenize } from "@/lib/tokenize";

export default function Home() {
  const [scriptText, setScriptText] = useState<string | null>(null);

  const script = useMemo(
    () => (scriptText ? tokenize(scriptText) : []),
    [scriptText],
  );

  if (scriptText === null) {
    return <ScriptInput onSubmit={setScriptText} />;
  }

  return <Teleprompter script={script} onBack={() => setScriptText(null)} />;
}
