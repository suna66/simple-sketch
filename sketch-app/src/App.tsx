import ThreeView from "./components/canvas/ThreeView"

/**
 * Root application component that renders the full-screen canvas view.
 */
function App() {
  return (
    <div className="w-screen h-screen bg-black scroll-none">
        <ThreeView />
    </div>
  )
}

export default App
