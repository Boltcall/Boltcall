import React, { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';

export default function CopyReply({ text, disabled = false }: { text: string; disabled?: boolean }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => setFeedback(''), [text]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('Draft copied. Paste it in the original conversation to reply.');
    } catch {
      setFeedback('Select the draft and copy it manually.');
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <p role="status" className="flex-1 min-w-36 text-xs text-zinc-600">
        {feedback || 'Copy and paste this draft in the original conversation to reply.'}
      </p>
      <button
        type="button"
        onClick={copy}
        disabled={disabled || !text.trim()}
        className="inline-flex items-center gap-1.5 rounded-md bg-brand-blue px-3 py-2 text-sm font-medium text-white hover:bg-brand-blue/90 disabled:opacity-50"
      >
        <Copy aria-hidden="true" className="h-3.5 w-3.5" />
        Copy draft
      </button>
    </div>
  );
}
