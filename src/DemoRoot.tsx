import { HashRouter } from "react-router-dom"
import App from "./App"
import { UiLogger } from "./components/UiLogger"
import { StoreProvider } from "./data/store"
import "./styles/index.css"

/** Hash routes keep the site shell separate from Netlify functions and archived static pages. */
export function DemoRoot() {
  return <StoreProvider>
    <HashRouter>
      <UiLogger />
      <App />
    </HashRouter>
  </StoreProvider>
}
