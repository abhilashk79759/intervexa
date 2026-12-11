'use client';

import dynamic from 'next/dynamic';

const CodingEditor = dynamic(() => import('@monaco-editor/react'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[340px] items-center justify-center bg-slate-950 text-slate-400 text-xs font-mono">
      Loading Code Editor...
    </div>
  ),
});

export default CodingEditor;
