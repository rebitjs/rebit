import { useState } from 'react'
import { render, fireEvent, screen, cleanup, act } from '@testing-library/react'

function Counter() {
  const [count, set] = useState(0)
  return <button onClick={async () => {
    await Promise.resolve()
    set(n => n + 1)
  }}>value {count}</button>
}
window.check = async () => {
  render(<Counter />)
  const button = screen.getByRole('button', { name: 'value 0' })
  await act(async () => fireEvent.click(button))
  await screen.findByText('value 1')
  cleanup()
  return !button.isConnected
}
