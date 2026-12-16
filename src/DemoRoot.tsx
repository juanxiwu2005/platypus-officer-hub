import { HashRouter } from "react-router-dom"
import App from "./App"
import { StoreProvider } from "./data/store"

/** Hash routes keep the site shell separate from Netlify functions and archived static pages. */
export function DemoRoot() {
  return <StoreProvider>
    <HashRouter>
      <App />
    </HashRouter>
  </StoreProvider>
}
