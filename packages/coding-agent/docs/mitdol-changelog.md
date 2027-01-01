# 밑돌 변경 기록 · mitdol release notes

## [2027.1.2-1]

senpi 증분(cb0b6f3f → 7463e5f5)과 대조해 결함 5건을 고쳤습니다.

- 셸: `&` 로 남긴 배경 프로그램이 계속 출력해도 명령이 약 1초 안에 돌아오고, 돌아온 뒤에도 그 프로그램의 출력관을 닫지 않아 다음 출력 때 죽지 않습니다. 출력이 중간에 끊겼으면 결과에 적습니다. 실행 환경 꼸러미(durable)의 같은 기다림도 같이 고쳤습니다.
- 지침 파일: `AGENTS.md`·`CLAUDE.md` 가 프로젝트 밖을 가리키는 링크면 읽지 않고 경고합니다. 사용자 전역 지침은 링크여도 그대로 읽습니다.
- 세션: 정책으로 거절된 입력을 다음 요청과 압축·가지 요약에 다시 보내지 않습니다. `--mode json` 이 거절·오류에서 종료 코드 1 로 끝납니다.
- 시험: 모델 목록 시험이 제공자가 거둘 수 있는 모델 이름을 집어 적지 않아, 목록을 새로 받아도 깨지지 않습니다.

Background programs left behind with `&` no longer stall the command or get killed on their next write: a command settles about a second after its shell exits, the pipes stay open, and a cut-off is noted in the result (same fix in the durable execution env). Instruction files that link outside their project are skipped with a warning; the user's global instructions still load through links. Input a provider's content policy refused is not sent again and stays out of compaction and branch summaries, and `--mode json` exits with status 1 on a refusal or error. Catalog tests no longer name models a provider can retire.

## [2027.1.1-2]

senpi(github.com/code-yeongyu/senpi cb0b6f3f)와 처음으로 전수 대조해 결함 19건을 고쳤습니다. pi 와의 공통 조상은 pi v1.0.0 입니다.

- 압축: 글이 없는 요약은 대화를 덮어쓰지 않고 압축을 실패로 둡니다. 요약 요청을 모델 창에 맞추고, 그래도 넘치면 절반으로 한 번 더 보냅니다. 한글·한자·가나를 글자마다 더 촘촘히 세어 압축 시점이 어긋나지 않게 합니다. 요약은 사용자가 쓰는 언어를 적어 두어 압축 뒤에도 그 언어로 답합니다.
- 파일: 세션 파일을 다시 쓸 때 새 파일에 쓰고 이름을 바꿉니다. 설정·인증·신뢰 파일도 같습니다. 링크는 링크인 채로 두고, 권한도 그대로입니다.
- 제공자: 429·503 의 `Retry-After` 를 턴 재시도가 지킵니다. Cloudflare 522 를 다시 시도합니다. 5xx 본문에 billing 이라는 낱말이 있다고 결제 오류로 보지 않습니다. 직접 적은 `anthropic-beta` 에 요청이 필요로 하는 beta 를 합칩니다. `reasoning_details` 는 스트림 번호 없이 돌려보내고, 게이트웨이의 `cache_creation_tokens` 를 캐시 쓰기로 셉니다.
- 그 밖: JSON 글로 온 배열·객체 인자를 풀어서 검사합니다. 이벤트를 받는 중 구독을 끊어도 다음 구독자가 받습니다. 셸에 있던 공용 클라우드 자격이 기본 모델을 가로채지 않습니다. 링크로 넣은 스킬이 바깥의 git 무시 규칙 때문에 빠지지 않습니다. 목록이 아닌 자원 설정은 알리고 무시합니다. 링크된 폴더를 거친 새 파일 쓰기도 서로 기다립니다. Windows 의 Git Bash 에서 `> nul` 을 `/dev/null` 로 바꿉니다.

## [2026.12.31-1]

- 처음 쓸 때 내려받는 `rg`(ripgrep 14.1.1)와 `fd`(10.3.0)의 판을 고정하고, 묶음마다 적어 둔 SHA-256 과 비교한 뒤에만 풉니다. 다른 파일은 설치하지 않습니다. 고정 묶음이 없는 대상(예: Linux arm64 의 ripgrep)은 시스템 패키지 관리자를 안내합니다.
- 한 세션에서 내린 프로젝트 신뢰 결정이 열려 있는 다른 세션에도 적용됩니다. 세션은 쉬는 틈에 결정을 받아 자원을 다시 읽고, `/reload` 도 저장된 결정을 따릅니다. `--trust`/`--no-trust` 로 고정한 세션은 움직이지 않습니다.

The `rg` (ripgrep 14.1.1) and `fd` (10.3.0) downloads are pinned and verified against recorded SHA-256 hashes before they are opened; a differing file is not installed, and a target without a pinned archive is pointed to the system package manager. A project-trust decision made in one session now reaches the sessions that are already open: they apply it at their next idle moment and reload their resources, `/reload` follows the stored decision too, and a session fixed with `--trust`/`--no-trust` stays as it is.

## [2026.12.30-3]

- 윈도우에서 설치 묶음을 설치하고 `mitdol update --from` 을 쓸 수 있습니다(시험판). 런처는 배치 파일 `bin\mitdol.cmd` 이고, 층의 명령을 만드는 `layer link` 도 윈도우에서는 `<명령>.cmd` 를 씁니다. 압축은 윈도우에 들어 있는 `tar.exe` 로 풉니다.
- 윈도우에서 하위 에이전트가 임시 폴더 아래의 작업 폴더를 "다른 사용자가 쓸 수 있다" 며 거절하던 것을 고쳤습니다. 윈도우에는 그 판단에 쓰는 권한 비트가 없습니다.
- 윈도우의 런처는 인자를 `%*` 로 넘기는 배치 파일이라, 인자를 cmd 규칙대로 이스케이프하지 않고 넘기면 `&` 같은 글자가 명령으로 읽힐 수 있습니다. 믿을 수 없는 글을 인자로 넘기지 마세요.
- Windows 11 ARM64, Node.js 22.24 에서 확인했습니다. macOS 와 Linux 의 동작은 달라지지 않습니다.

A release archive can be installed on Windows, and `mitdol update --from` works there (experimental). The launcher is a batch file, `bin\mitdol.cmd`; `layer link` writes `<command>.cmd` on Windows too. The archive is unpacked with the `tar.exe` that comes with Windows. A sub-agent no longer refuses a working folder below the temporary folder on Windows as writable by others: Windows has no permission bits to judge that by. Verified on Windows 11 ARM64 with Node.js 22.24; nothing changes on macOS and Linux.

## [2026.12.30-2]

- `fd`·`rg` 를 내려받는 시간을 모두 합쳐 120초로 끊던 것을, 120초 동안 한 바이트도 오지 않을 때만 끊도록 바꿨습니다. 느린 회선에서도 받는 중이면 끝까지 받습니다. 끊을 때는 어느 주소가 얼마 동안 조용했는지 말합니다.
- 이 판에는 버그 보고를 올리는 곳이 없는데도 터미널이 `/bug` 를 가로채 "disabled in this build" 라고 했습니다. 이제 가로채지 않으므로 층이 `/bug` 명령을 내놓을 수 있습니다.

The download of `fd` and `rg` ended after 120 seconds in all, also when it was only slow. It now ends when nothing has arrived for 120 seconds, and says so. This build has nowhere to upload a bug report, yet the terminal took `/bug` for itself to say that it is disabled; it now leaves the command to a layer that offers one.

## [2026.12.30-1]

- `*` 로 시작하는 `deny`·`ask` 규칙(예: 열쇠 파일이나 환경 파일을 막는 규칙)이 하나라도 있으면 모든 폴더의 `grep`·`find`·`ls` 가 거절되던 문제를 고쳤습니다. 이제 그런 규칙은 자기가 가리키는 파일과 폴더의 검색만 거절하고, 다른 폴더를 검색할 때는 해당하는 파일을 결과에서 뺍니다. 결과에는 규칙 때문에 빠진 것이 있을 수 있다는 줄이 붙습니다.
- 위치를 적은 규칙(`/비밀/*` 같은 것)이 가리키는 곳의 위 폴더 검색은 전처럼 거절합니다. 확장이 `grep`·`find`·`ls` 라는 이름을 가져간 도구도 전처럼 거절합니다.

One `deny` or `ask` rule with a leading wildcard, as rules for key files have it, refused `grep`, `find` and `ls` in every folder. Such a rule now refuses only the files and folders it means; in a search of another folder they are left out of the result, which says so. Searches above a place that a rule names are still refused, and so are tools of extensions that took the name of a search.

## [2026.12.29-2]

- 제공자가 모델을 더는 제공하지 않으면(`model_not_found` 와 여러 제공자의 같은 뜻의 문구) `fallbackModels` 의 다음 모델이 바로 이어받습니다. 전에는 그 자리에서 요청이 끝났습니다. 정책에 따른 거절, 403, 다른 400·404 오류는 전처럼 넘기지 않습니다.
- `model_fallback` 의 `reason` 에 `model_not_found` 가 더해졌습니다(층 API 1.6.0). `fallbackModels` 를 적지 않았으면 달라지는 것이 없습니다.

When a provider no longer serves the model (`model_not_found`, or the same in the words of other providers), the next model of `fallbackModels` takes over at once. Before, the request ended there. Refusals by policy, 403 and other 400 or 404 errors still stop. `model_fallback` has the new reason `model_not_found` (layer API 1.6.0). Without `fallbackModels` nothing changes.

## [2026.12.29-1]

- 임시 폴더 아래의 하위 에이전트 작업 폴더가 그룹 쓰기 가능해도, 그 위에 같은 사용자의 닫힌 폴더(그룹·다른 사람이 들어갈 수 없는 폴더)가 있으면 받아들입니다. umask 가 0002 인 리눅스에서 하위 에이전트가 "Child cwd is group or world writable" 로 거절되던 문제입니다. 누구나 쓸 수 있는 폴더는 그대로 거절합니다.

A child agent's folder under the temporary root that is group-writable, as a umask of 0002 makes it, is now accepted when a folder of the same owner above it is closed to group and others. On Linux with that umask, child agents were refused with "Child cwd is group or world writable". World-writable folders are still refused.

## [2026.12.28-2]

- 층의 도구를 필요할 때만 실을 수 있습니다(`exposure: "deferred"`). 모델이 `tool_search`로 찾기 전에는 요청에 들어가지 않습니다. 이런 도구가 있는 층을 쓰면 `tool_search`가 자동으로 켜집니다.
- 층이 세션의 이름과 생각 수준을 읽고 바꾸며, 사용자가 쓰고 있는 글과 아직 전달되지 않은 자기 메시지를 볼 수 있습니다(층 API 1.5.0).
- 층을 쓰지 않으면 달라지는 것이 없습니다.

Tools of a layer can now load on demand (`exposure: "deferred"`): they are not part of a request until the model finds them with `tool_search`, which is switched on when a layer has such tools. A layer can read and change the name and thinking level of its session, and see the user's unsent text and its own messages that still wait (layer API 1.5.0). Without a layer nothing changes.

## [2026.12.28-1]

- 버전 형식이 `년.월.일-그날의 몇 번째`로 바뀌었습니다. 0.1.2 다음 판입니다.
- 층의 `requires` 범위가 `-1`이 붙은 버전도 비교합니다. `*`나 `>=0.1.0` 같은 범위가 새 형식을 받아들입니다.
- 작업 층이 셸 명령의 확인 질문을 대신 승인할 수 있습니다(층 API 1.4.0의 `approveShell`). 사용자가 이번 실행에 한해 켜는 모드를 위한 것입니다. `engine.json`의 거부(`deny`) 규칙과 다른 도구의 확인은 그대로입니다. 층을 쓰지 않으면 달라지는 것이 없습니다.

A work layer can now approve shell commands that would otherwise ask (`approveShell`, layer API 1.4.0), for a mode the user turns on for one run. `deny` rules and the questions of other tools are unchanged. Without a layer nothing changes. Versions are now `year.month.day-count of that day`; this release follows 0.1.2. Ranges in a layer's `requires`, such as `*` or `>=0.1.0`, accept such versions.

## [0.1.2]

- 시작 화면과 `/changelog`에는 이제 밑돌의 새 소식만 표시합니다.
- 0.1.2의 `update --from`은 같은 꾸러미를 다시 적용할 수 있습니다. 0.1.0 또는 0.1.1로 되돌렸다면 소스의 `docs/INSTALL.md`에 따라 새 꾸러미의 갱신 도구를 사용하세요. 저장된 파일이 다르면 전환하지 않습니다. `--help`에 로컬 갱신과 `rollback` 사용법을 추가했습니다.
- 제품 자체 갱신을 지원하지 않는 파생판은 확장 갱신과 자체 갱신을 구분해 안내합니다.
- 배포물에서 게임 예제와 쓰지 않는 강조 테마를 제외하고 외부 코드의 라이선스 고지를 보완했습니다.

Startup and `/changelog` now show only mitdol notes. Local updates check an existing release before reusing it. After rolling back to 0.1.0 or 0.1.1, use the updater from the new archive as described in `docs/INSTALL.md`. The help text distinguishes product and extension updates. This release also removes an example and unused themes and expands third-party notices.
