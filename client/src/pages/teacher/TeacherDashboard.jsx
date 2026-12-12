/**
 * Teacher workspace. The home screen is the list of question papers (create one, open one, fill each subject).
 * Everything else - question bank, OMR, older papers - is one click away in the side menu.
 */
import { useContext, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { LayoutDashboard, FilePlus2, Database, FolderOpen, Trophy, Archive, ScanLine, Image as ImageIcon } from 'lucide-react';
import { AuthContext } from '../../context/AuthContext';
import { PortalShell } from '../admin/admin-dashboard/AdminShell';
import PaperHome from '../../papers/PaperHome';
import AddQuestion from './AddQuestion';
import SavedPapers from './SavedPapers';
import TemplateCart from './TemplateCart';
import GrandTestList from '../admin/GrandTestList';
import { GrandTestHome } from '../../papers/GrandTests';
import PreviousYearPapers from '../admin/PreviousYearPapers';
import TeacherOmr from './omr/TeacherOmr';

const TEACHER_NAV = [
    {
        group: 'Question papers',
        items: [
            { title: 'My papers', path: '/teacher/dashboard', Icon: LayoutDashboard, desc: 'Every paper and how far along it is' },
            { title: 'Create paper', path: '/papers/new', Icon: FilePlus2, desc: 'NEET, JEE, CET or assignment' },
        ],
    },
    {
        group: 'Library',
        items: [
            { title: 'Question Bank', path: '/teacher/dashboard/add-question', Icon: Database, desc: 'Add and manage questions' },
            { title: 'Older papers', path: '/teacher/dashboard/saved-papers', Icon: FolderOpen, desc: 'Papers made before the new screens' },
            { title: 'Grand Tests', path: '/teacher/dashboard/grand-tests', Icon: Trophy, desc: 'Grand test archives' },
            { title: 'Previous Year Papers', path: '/teacher/dashboard/previous-year-papers', Icon: Archive, desc: 'PYQs and answer keys' },
        ],
    },
];

const teacherTitleFor = (pathname) => {
    if (pathname.includes('add-question')) return 'Question Bank';
    if (pathname.includes('saved-papers')) return 'Older papers';
    if (pathname.includes('grand-tests')) return 'Grand Tests';
    if (pathname.includes('previous-year-papers')) return 'Previous Year Papers';
    if (pathname.includes('omr')) return 'OMR Evaluation';
    return 'Question papers';
};

const TeacherDashboard = () => {
    const { user } = useContext(AuthContext);
    const [showTemplateCart, setShowTemplateCart] = useState(false);
    const hasOmr = Boolean(user?.role === 'admin' || user?.omrAccess || user?.omr_access);

    const nav = hasOmr
        ? [{ ...TEACHER_NAV[0], items: [...TEACHER_NAV[0].items, { title: 'OMR Evaluation', path: '/teacher/dashboard/omr', Icon: ScanLine, desc: 'Scan sheets and see results' }] }, TEACHER_NAV[1]]
        : TEACHER_NAV;

    const cfg = {
        id: 'teacher', home: '/teacher/dashboard', portal: `Faculty portal · ${user?.subject || 'PCMB'}`, nav, titleFor: teacherTitleFor,
        user: { initials: user?.subject ? user.subject.substring(0, 2).toUpperCase() : 'FC', name: user?.name || 'Faculty member', sub: `${user?.subject || 'PCMB'} department` },
        actions: [{ title: 'Institutional Templates', Icon: ImageIcon, desc: 'Approved header graphics', run: () => setShowTemplateCart(true) }],
        topRight: null,
        quickActions: [
            { title: 'Create a paper', desc: 'NEET, JEE, CET or assignment', Icon: FilePlus2, to: '/papers/new' },
        ],
    };

    return (
        <PortalShell cfg={cfg}>
            <Routes>
                <Route path="/" element={<PaperHome />} />
                <Route path="add-question" element={<AddQuestion />} />
                <Route path="saved-papers" element={<SavedPapers />} />
                <Route path="grand-tests" element={<GrandTestHome />} />
                <Route path="grand-tests/uploaded" element={<GrandTestList />} />
                <Route path="previous-year-papers" element={<PreviousYearPapers />} />
                <Route path="assignments" element={<Navigate to="/papers/new/ASSIGNMENT" replace />} />
                <Route path="omr/*" element={<TeacherOmr />} />
                <Route path="*" element={<Navigate to="/teacher/dashboard" replace />} />
            </Routes>

            {showTemplateCart && (
                <TemplateCart onClose={() => setShowTemplateCart(false)} />
            )}
        </PortalShell>
    );
};

export default TeacherDashboard;
