import React from "react"
import ReactDOM from "react-dom/client"
import App from "./App.jsx"

// Initialize Telegram Mini App if available
if (window.Telegram?.WebApp) {
  window.Telegram.WebApp.ready()
  window.Telegram.WebApp.expand()
  window.Telegram.WebApp.setHeaderColor("#0a0a0f")
  window.Telegram.WebApp.setBackgroundColor("#0a0a0f")
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
