import { BsFiletypePng } from "react-icons/bs";
import { BsFiletypePsd } from "react-icons/bs";

export interface ExportProp {
    onClick: (type: string) => void;
}

export default function Export(prop: ExportProp) {
    return (
        <div className="flex items-center gap-2.5 pl-3 border-l border-white/15">
            <button
                type="button"
                onClick={() => prop.onClick("png")}
                className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Export PNG"
            >
                <BsFiletypePng size="24" />
            </button>
            <button
                type="button"
                onClick={() => prop.onClick("psd")}
                className="px-4 py-2 rounded bg-white/10 hover:bg-white/20 cursor-pointer"
                title="Export PSD"
            >
                <BsFiletypePsd size="24" />
            </button>
        </div>
    );
}
