import type { ToolRegister } from "../types";
import { registerCreateSemanticCatalogTool } from "./createSemanticCatalog";
import { registerCreateSemanticTableTool } from "./createSemanticTable";
import { registerDeleteSemanticTableTool } from "./deleteSemanticTable";
import {
  registerDescribeSemanticExploreTool,
  registerListSemanticModelsTool,
  registerListSemanticQuestionsTool,
  registerSemanticQueryTool,
  registerValidateSemanticModelTool,
  registerSemanticModelGuideTool,
  registerSemanticModelTemplateTool,
  registerGetSemanticModelTool,
  registerSaveSemanticModelTool,
  registerCompileSemanticQueryTool,
  registerListSemanticRollupsTool,
  registerImportSemanticOssieTool,
} from "./semanticModel";

export const registerSemanticTools: ToolRegister = (server) => {
  registerCreateSemanticCatalogTool(server);
  registerCreateSemanticTableTool(server);
  registerDeleteSemanticTableTool(server);
  registerListSemanticModelsTool(server);
  registerDescribeSemanticExploreTool(server);
  registerListSemanticQuestionsTool(server);
  registerSemanticQueryTool(server);
  registerCompileSemanticQueryTool(server);
  registerListSemanticRollupsTool(server);
  registerValidateSemanticModelTool(server);
  registerSemanticModelGuideTool(server);
  registerSemanticModelTemplateTool(server);
  registerGetSemanticModelTool(server);
  registerSaveSemanticModelTool(server);
  registerImportSemanticOssieTool(server);
};
