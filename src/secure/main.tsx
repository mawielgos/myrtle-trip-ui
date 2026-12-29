import React from "react";
import ReactDOM from "react-dom/client";
import SecureDevApp from "./SecureDevApp";
import api from "../api/api";
import { createSecureTransport } from "./secureTransport";
import "../App.css";
import "../components/layout/AppShell.css";
import "../styles/responsive.css";
import "./secureDev.css";

const transport = createSecureTransport(api);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <SecureDevApp transport={transport} />
  </React.StrictMode>
);
