import { BrushEngine } from "./brush/BrushEngine";
import type { WorkerInMessage } from "./brush/types";

export type {
    CleanRoughOptions,
    CleanRoughPreset,
    LassoMode,
    LayerMeta,
    PaperType,
    PencilGrade,
    PluginImportResult,
    PluginSummary,
    ProjectSummary,
    RestoredAppState,
    SaveStatus,
    SelectionCombineMode,
    ToolType,
    ViewTransformState,
    WorkerInMessage,
    WorkerOutMessage,
} from "./brush/types";

const engine = new BrushEngine((msg) => self.postMessage(msg));

/**
 * Dispatches incoming worker messages to the BrushEngine instance.
 */
self.onmessage = (e: MessageEvent<WorkerInMessage>) => {
    const msg = e.data;
    switch (msg.type) {
        case "init":
            void engine.init(
                msg.canvas,
                msg.width,
                msg.height,
                msg.docWidth,
                msg.docHeight,
            );
            break;
        case "resize":
            engine.resizeViewport(msg.width, msg.height);
            break;
        case "pointer":
            engine.processPointer(msg.data);
            break;
        case "setTool":
            engine.setTool(msg.tool);
            break;
        case "setLassoMode":
            engine.setLassoMode(msg.mode);
            break;
        case "setSelectionCombineMode":
            engine.setSelectionCombineMode(msg.mode);
            break;
        case "invertSelection":
            engine.invertSelection();
            break;
        case "clearSelectionMask":
            engine.clearSelectionMask();
            break;
        case "previewCleanRough":
            engine.previewCleanRough(msg.options, msg.requestId);
            break;
        case "applyCleanRough":
            engine.applyCleanRough(msg.options, msg.requestId);
            break;
        case "setShiftPressed":
            engine.setShiftPressed(msg.pressed);
            break;
        case "setColor":
            engine.setColor(msg.color, msg.alpha);
            break;
        case "pickColor":
            engine.pickColorAt(msg.screenX, msg.screenY);
            break;
        case "floodFill":
            engine.floodFillAt(msg.screenX, msg.screenY);
            break;
        case "setSize":
            engine.setToolSize(msg.size, msg.tool, msg.pluginId);
            break;
        case "setGrade":
            engine.setPencilGrade(msg.grade);
            break;
        case "setPaperType":
            engine.setPaperType(msg.paperType);
            break;
        case "zoomAt":
            engine.viewTransform.zoomAt(msg.factor, msg.screenX, msg.screenY);
            break;
        case "panBy":
            engine.viewTransform.panBy(msg.deltaX, msg.deltaY);
            break;
        case "rotateBy":
            engine.viewTransform.rotateBy(msg.deltaRad);
            break;
        case "toggleFlipX":
            engine.viewTransform.toggleFlipX();
            break;
        case "resetView":
            engine.viewTransform.reset();
            break;
        case "exportPng":
            void engine.exportPng(msg.includePaper);
            break;
        case "exportPsd":
            void engine.exportAsPSD();
            break;
        case "undo":
            engine.undo();
            break;
        case "redo":
            engine.redo();
            break;
        case "cancelStroke":
            engine.cancelStroke();
            break;
        case "snapShape":
            engine.snapShape();
            break;
        case "commitSelection":
            engine.commitSelection();
            break;
        case "cancelSelection":
            engine.cancelSelection();
            break;
        case "clear":
            engine.clearLayer();
            break;
        case "saveNow":
            engine.saveNow(true);
            break;
        case "newProject":
            engine.newProject();
            break;
        case "listProjects":
            engine.listProjects();
            break;
        case "loadProject":
            engine.loadProject(msg.projectId);
            break;
        case "deleteProject":
            engine.deleteProject(msg.projectId);
            break;
        case "addLayer":
            engine.addLayer();
            break;
        case "deleteLayer":
            engine.deleteLayer(msg.layerId);
            break;
        case "selectLayer":
            engine.selectLayer(msg.layerId);
            break;
        case "reorderLayer":
            engine.reorderLayer(msg.layerId, msg.toIndex);
            break;
        case "setLayerOpacity":
            engine.setLayerOpacity(msg.layerId, msg.opacity);
            break;
        case "setLayerVisible":
            engine.setLayerVisible(msg.layerId, msg.visible);
            break;
        case "listPlugins":
            engine.listPlugins();
            break;
        case "importPlugin":
            engine.importPlugin(msg.zipBuffer);
            break;
        case "deletePlugin":
            engine.deletePlugin(msg.pluginId);
            break;
        case "setPlugin":
            engine.setPlugin(msg.pluginId);
            break;
        case "dispose":
            engine.dispose();
            break;
    }
};
