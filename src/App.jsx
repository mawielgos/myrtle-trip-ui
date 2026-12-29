import { AppDialogProvider } from "./components/common/AppDialog";
import AppRoutes from "./router/AppRoutes";

export default function App({ offlineDev = false } = {}) {
  return (
    <AppDialogProvider>
      <AppRoutes secureHeader={offlineDev ?
        <header className="gem-secure-heading gem-secure-admin-header">
          <span className="gem-secure-muted">Offline DEV · No login</span>
        </header> : undefined} />
    </AppDialogProvider>
  );
}