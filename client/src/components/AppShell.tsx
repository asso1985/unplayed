import { Outlet } from 'react-router-dom';
import Header from './Header';
import TabBar from './TabBar';
import UpdateBanner from './UpdateBanner';

export default function AppShell() {
  return (
    <div id="app">
      <Header />
      <div id="content">
        <UpdateBanner />
        <Outlet />
      </div>
      <TabBar />
    </div>
  );
}
