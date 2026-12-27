# mitdol · 밑돌

mitdol is a terminal coding agent engine. Resume a saved session or add tools and commands through a work layer without changing the engine.

밑돌은 터미널에서 쓰는 코딩 에이전트 엔진입니다. 저장한 세션을 이어 가고 엔진을 고치지 않고도 작업 층으로 도구와 명령을 추가할 수 있습니다.

## Install with npm · npm으로 설치

Node.js 22.19+ is required. You can install and run mitdol from npm without a source checkout:

Node.js 22.19 이상이 필요합니다. 소스 없이 npm으로 밑돌을 설치하고 실행할 수 있습니다.

~~~sh
npm install -g mitdol
mitdol --version
mitdol
~~~

To update, run `npm install -g mitdol@latest`. To remove, run `npm uninstall -g mitdol`. In 0.1.2, `mitdol update` cannot find the latest release and `mitdol rollback` has no npm history to restore. Use npm for this installation.

갱신은 `npm install -g mitdol@latest`, 삭제는 `npm uninstall -g mitdol`로 합니다. 0.1.2의 `mitdol update`는 최신 판을 조회하지 못하며, `mitdol rollback`은 npm 설치 이력을 복원하지 못합니다.

## Alternative: managed local install · 다른 방법: 로컬 꾸러미 설치

Use Node.js 22.19 or newer. In the matching **source checkout**, save a verified release archive as `mitdol.tgz`. The installer is in the source tree, not in the archive.

Node.js 22.19 이상이 필요합니다. 출처와 체크섬을 확인한 꾸러미를 해당 판 **소스 저장소 루트**에 `mitdol.tgz`로 놓으세요. 설치 도구는 꾸러미가 아니라 소스에 있습니다.

~~~sh
node scripts/install/install.mjs --tarball ./mitdol.tgz --home "$HOME"
"$HOME/.mitdol/bin/mitdol" --version
"$HOME/.mitdol/bin/mitdol" --help
"$HOME/.mitdol/bin/mitdol"
~~~

Run the last command in your project. Model requests need a configured provider. Use only trusted layers: permission prompts are not an OS sandbox.

마지막 명령은 작업할 폴더에서 실행하세요. 모델을 쓰려면 제공자 설정이 필요합니다. 권한 확인만으로는 운영체제 수준의 격리가 되지 않으므로 신뢰하는 층만 사용하세요.

## Managed updates only · 로컬 설치 전용 갱신과 되돌리기

Save a verified newer archive as `mitdol-next.tgz`. The second command is optional: it restores the previous release once.

확인한 새 꾸러미를 `mitdol-next.tgz`로 놓으세요. 두 번째 명령은 이전 판으로 한 번 되돌릴 때만 실행합니다.

~~~sh
"$HOME/.mitdol/bin/mitdol" update --from ./mitdol-next.tgz
"$HOME/.mitdol/bin/mitdol" rollback
~~~

After a rollback to 0.1.0 or 0.1.1, its updater rejects a previously installed release. See the recovery procedure in the source tree’s `docs/INSTALL.md`.

0.1.0 또는 0.1.1로 되돌리면 그 판의 갱신 도구는 이미 설치한 판을 거절합니다. 소스의 `docs/INSTALL.md`에 있는 복구 절차를 사용하세요.

## Origin and license · 출처와 라이선스

Forked from [pi](https://github.com/earendil-works/pi) under MIT. Retained pi guides are upstream references, not mitdol installation instructions. Bundled components keep their own licenses. See LICENSE and NOTICE.

밑돌은 MIT 라이선스의 pi에서 갈라져 나왔습니다. 남겨 둔 pi 문서는 상류 참고 자료이며 밑돌 설치 안내가 아닙니다. 포함된 외부 코드는 원래 라이선스를 따릅니다. LICENSE와 NOTICE를 확인하세요.
