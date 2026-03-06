import { config } from "../package.json";
import hooks from "./hooks";
import { ZoteroToolkit } from "zotero-plugin-toolkit";

class Addon {
    public data: {
        alive: boolean;
        config: typeof config;
        initialized?: boolean;
        ztoolkit: ZoteroToolkit;
    };
    public hooks: typeof hooks;

    constructor() {
        this.data = {
            alive: true,
            config,
            initialized: false,
            ztoolkit: new ZoteroToolkit(),
        };
        this.hooks = hooks;

        // 初始化 ztoolkit 日志前缀
        this.data.ztoolkit.basicOptions.log.prefix = `[${config.addonName}]`;
    }
}

export default Addon;
