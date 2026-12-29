import React from "react";
import ReactDOM from "react-dom/client";
import SecureDevApp from "./SecureDevApp";
import "../App.css";
import "../components/layout/AppShell.css";
import "./secureDev.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <SecureDevApp />
  </React.StrictMode>
);
