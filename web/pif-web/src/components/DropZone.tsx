import { useRef, useState } from "react";

interface Props {
  onFile: (file: File) => void;
  disabled?: boolean;
  resetKey: number;
}

export function DropZone({ onFile, disabled, resetKey }: Props): JSX.Element {
  const [over, setOver] = useState(false);
  const depth = useRef(0);

  const pick = (list: FileList | null | undefined): void => {
    const f = list?.[0];
    if (f && !disabled) onFile(f);
  };

  return (
    <label
      className={`dropzone${over ? " is-over" : ""}${disabled ? " is-disabled" : ""}`}
      data-testid="dropzone"
      onDragEnter={(e) => {
        e.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        pick(e.dataTransfer?.files);
      }}
    >
      <input
        key={resetKey}
        type="file"
        accept=".gif,image/gif"
        className="visually-hidden"
        data-testid="file-input"
        disabled={disabled}
        onChange={(e) => pick(e.target.files)}
      />
      <span className="dz-title">Drop a GIF here</span>
      <span className="dz-sub">or choose a file. It stays on this device.</span>
    </label>
  );
}
