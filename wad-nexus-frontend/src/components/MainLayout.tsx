import Header from './Header';
// import Sidebar from './Sidebar';
// import AudioPlayer from './AudioPlayer';

interface MainLayoutProps {
    children: React.ReactNode;
    sidebarContent?: React.ReactNode; // Adding an optional sidebar content prop
}

export default function MainLayout({ children, sidebarContent }: MainLayoutProps) {
    return (
        <div className="site-container">

            <div className="content-wrapper">
                {/* Top part (Header) */}
                <Header />

                {/* Middle part (Sidebar + Main content) */}
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: '300px 1fr', // I increased it to 300px so that the DOS player fits nicely when scaled down, or adjusted
                    flex: 1
                }}>
                    {/* Left side */}
                    <div style={{ backgroundColor: '#050505', borderRight: '1px solid #222', padding: '20px' }}>
                        {sidebarContent ? sidebarContent : <span style={{ color: '#444' }}>[ Menu area ]</span>}
                    </div>

                    {/* Main content */}
                    <main style={{ padding: '20px', backgroundColor: '#000', color: '#fff' }}>
                        {children}
                    </main>
                </div>

                {/* Bottom part (Footer) */}
                <footer className="doom-footer">
                    WADNEXUS © 2026 | Powered by Vite + React + TS
                </footer>
            </div>
        </div>
    );
}