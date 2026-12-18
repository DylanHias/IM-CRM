'use client';

import { MentionEditor } from '@/components/mentions/MentionEditor';

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  className?: string;
  editorClassName?: string;
  'aria-labelledby'?: string;
}

export function RichTextEditor(props: RichTextEditorProps) {
  return <MentionEditor mode="rich" {...props} />;
}
