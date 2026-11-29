import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { Sheet, useSheetClose } from '../features/trip/Sheet'
import { Button, Copy, Heading } from './primitives'

/** What a confirmation asks. `destructive` draws the confirm button in the danger style. */
export type ConfirmRequest = {
  title: string
  message?: string
  confirmLabel: string
  cancelLabel?: string
  destructive?: boolean
}

type Ask = (request: ConfirmRequest) => Promise<boolean>
const ConfirmContext = createContext<Ask | null>(null)

/**
 * Asks before a destructive or hard-to-undo action, on every platform (React Native's Alert does nothing on web).
 * Wrap the app in <ConfirmProvider>; then `const confirm = useConfirm()` and `if (await confirm({...})) doIt()`.
 * Outside a provider it resolves true, so a screen rendered alone in a test still works.
 */
export function useConfirm(): Ask {
  return useContext(ConfirmContext) ?? (async () => true)
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<ConfirmRequest | null>(null)
  const answer = useRef<((value: boolean) => void) | null>(null)
  const result = useRef(false)
  const ask = useCallback<Ask>((next) => new Promise<boolean>((resolve) => {
    answer.current?.(false)
    answer.current = resolve
    result.current = false
    setRequest(next)
  }), [])
  // The sheet calls onClose after its exit animation, whichever way it was closed (scrim, Escape, a button).
  const closed = () => {
    answer.current?.(result.current)
    answer.current = null
    setRequest(null)
  }
  return <ConfirmContext.Provider value={ask}>
    <View style={{ flex: 1 }}>
      {children}
      {request && <Sheet onClose={closed} closeLabel={request.cancelLabel ?? 'Cancel'}>
        <ConfirmBody request={request} onConfirm={() => { result.current = true }} />
      </Sheet>}
    </View>
  </ConfirmContext.Provider>
}

function ConfirmBody({ request, onConfirm }: { request: ConfirmRequest; onConfirm(): void }) {
  const close = useSheetClose()
  return <View accessibilityRole="alert" style={{ gap: 10 }}>
    <Heading>{request.title}</Heading>
    {!!request.message && <Copy muted>{request.message}</Copy>}
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
      <Button grow label={request.cancelLabel ?? 'Cancel'} onPress={close} />
      <Button grow kind={request.destructive ? 'danger' : 'primary'} label={request.confirmLabel} onPress={() => { onConfirm(); close() }} />
    </View>
  </View>
}
