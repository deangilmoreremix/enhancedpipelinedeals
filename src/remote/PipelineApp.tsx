import "../index.css";
import "../styles/global-dark-mode.css";
import SmartCRMApp from "../SmartCRMApp";
import type { SmartCRMRemoteProps } from "../types/remote";

// A real component (not a bare re-export of ../SmartCRMApp): a pure re-export gets folded
// into the SmartCRMApp chunk by the bundler, so "./PipelineApp" never gets its own
// __federation_expose chunk and remoteEntry.js ships an unresolved placeholder.
const PipelineApp = (props: SmartCRMRemoteProps) => <SmartCRMApp {...props} />;

export default PipelineApp;
