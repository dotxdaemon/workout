// ABOUTME: Number pad for entering weight and reps without the system keyboard.
// ABOUTME: Keeps focus in the field being edited while its keys are pressed.
import { BackspaceIcon } from './icons'

interface NumberPadProps {
  allowDecimal: boolean
  onKey: (key: string) => void
  onDelete: () => void
}

export function NumberPad({ allowDecimal, onKey, onDelete }: NumberPadProps) {
  return (
    <div
      className="number-pad"
      role="group"
      aria-label="Number pad"
      onMouseDown={(event) => event.preventDefault()}
    >
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => (
        <button
          key={key}
          type="button"
          className="number-pad__key"
          onClick={() => onKey(key)}
        >
          {key}
        </button>
      ))}
      {allowDecimal ? (
        <button type="button" className="number-pad__key" onClick={() => onKey('.')}>
          .
        </button>
      ) : (
        <span />
      )}
      <button type="button" className="number-pad__key" onClick={() => onKey('0')}>
        0
      </button>
      <button
        type="button"
        className="number-pad__key number-pad__key--delete"
        aria-label="Delete"
        onClick={onDelete}
      >
        <BackspaceIcon width={24} height={24} />
      </button>
    </div>
  )
}
