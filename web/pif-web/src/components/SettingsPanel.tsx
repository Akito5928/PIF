import { DEFAULT_SETTINGS, type ConvertSettings, type OutputWidth } from "../converter/types";
import { hexToRgb } from "../utils/format";

interface Props {
  settings: ConvertSettings;
  customColor: string;
  disabled: boolean;
  onChange: (s: ConvertSettings, customColor?: string) => void;
}

type BgChoice = "transparent" | "white" | "black" | "custom";

function choiceOf(s: ConvertSettings): BgChoice {
  if (s.background.type === "transparent") return "transparent";
  const [r, g, b] = s.background.color;
  if (r === 255 && g === 255 && b === 255) return "white";
  if (r === 0 && g === 0 && b === 0) return "black";
  return "custom";
}

export function SettingsPanel({ settings, customColor, disabled, onChange }: Props): JSX.Element {
  const choice = choiceOf(settings);
  const setBg = (c: BgChoice, color = customColor): void => {
    if (c === "transparent") onChange({ ...settings, background: { type: "transparent" } }, color);
    else if (c === "white") onChange({ ...settings, background: { type: "solid", color: [255, 255, 255] } }, color);
    else if (c === "black") onChange({ ...settings, background: { type: "solid", color: [0, 0, 0] } }, color);
    else {
      const rgb = hexToRgb(color) ?? [255, 255, 255];
      onChange({ ...settings, background: { type: "solid", color: rgb } }, color);
    }
  };
  return (
    <fieldset className="card settings" disabled={disabled} data-testid="settings">
      <legend>Settings</legend>
      <label className="field">
        <span>Output width</span>
        <select
          value={settings.maxWidth}
          onChange={(e) => onChange({ ...settings, maxWidth: Number(e.target.value) as OutputWidth })}
          data-testid="width-select"
        >
          <option value={0}>Auto (up to 1280 px)</option>
          <option value={320}>320 px</option>
          <option value={640}>640 px</option>
          <option value={960}>960 px</option>
          <option value={1280}>1280 px</option>
        </select>
      </label>
      <label className="field">
        <span>Background</span>
        <select value={choice} onChange={(e) => setBg(e.target.value as BgChoice)} data-testid="background-select">
          <option value="transparent">Keep transparency</option>
          <option value="white">White</option>
          <option value="black">Black</option>
          <option value="custom">Custom colour</option>
        </select>
      </label>
      {choice === "custom" && (
        <label className="field">
          <span>Colour</span>
          <input type="color" value={customColor} onChange={(e) => setBg("custom", e.target.value)} data-testid="custom-color" />
        </label>
      )}
      <ul className="fixed-settings">
        <li>
          <span>Timing</span> Preserved from the GIF
        </li>
        <li>
          <span>Image format</span> Automatic (PNG, or JPEG when 15% smaller)
        </li>
        <li>
          <span>Frame limit</span> 500 frames, 25 MB
        </li>
      </ul>
      <button type="button" className="link" disabled={disabled} onClick={() => onChange({ ...DEFAULT_SETTINGS }, "#ffffff")}>
        Restore defaults
      </button>
    </fieldset>
  );
}
