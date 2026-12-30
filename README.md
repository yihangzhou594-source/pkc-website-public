# Pokfulam King's Cup — public source reference

薄扶林王者杯网站、赛事工作台及 Live 的部分实现源码快照，供了解项目结构和实现方式。正式生产仓库保持私有，并继续独立维护。本仓库不含其历史、运行数据、生产配置或部署流程。

This is a deliberately curated, source-only snapshot, not a runnable production deployment or a backup. It includes selected application source, schema/migration definitions and synthetic test material. The production host addresses and client identifiers have been neutralized; no production credentials or deployment settings are provided. Some references, dependencies, fixtures, and tests are intentionally incomplete because generated bundles, archived matches, documents, images, fonts, logos, image-derived hero feature datasets, game assets, internal operational instructions, and deployment/CI automation have been omitted. Do not use these files with a production database or service.

The original project has not selected a project-wide open-source license. Public visibility does not grant a license to copy, distribute or deploy the original code or third-party assets. Included third-party Supabase notices and licenses remain applicable to their respective third-party files only. All other third-party names and trademarks belong to their respective owners. No permission to redistribute graphics or other omitted assets is implied.

## Components
- main-site/: selected website and registration/points/account workflow source.
- office/: selected workbench client, service and generic database definitions.
- live/: selected competition control, overlay, and match-data source.
- Test scripts are development references, not evidence of a supported standalone deployment.

No GitHub Actions or deployment configuration is installed in this snapshot.
