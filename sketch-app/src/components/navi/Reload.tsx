import { IoReload } from "react-icons/io5";

export interface ReloadProps {
        onClick: () => void;
}


export default function Reload({ onClick }: ReloadProps) {
    return (
        <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
            <button onClick={onClick} className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer" title="Reload">
                <IoReload size={24} /> 
            </button>
        </div>
    );
}