# 밑돌 변경 기록 · mitdol release notes

## [0.1.2]

- 시작 화면과 `/changelog`에는 이제 밑돌의 새 소식만 표시합니다.
- 0.1.2의 `update --from`은 같은 꾸러미를 다시 적용할 수 있습니다. 0.1.0 또는 0.1.1로 되돌렸다면 소스의 `docs/INSTALL.md`에 따라 새 꾸러미의 갱신 도구를 사용하세요. 저장된 파일이 다르면 전환하지 않습니다. `--help`에 로컬 갱신과 `rollback` 사용법을 추가했습니다.
- 제품 자체 갱신을 지원하지 않는 파생판은 확장 갱신과 자체 갱신을 구분해 안내합니다.
- 배포물에서 게임 예제와 쓰지 않는 강조 테마를 제외하고 외부 코드의 라이선스 고지를 보완했습니다.

Startup and `/changelog` now show only mitdol notes. Local updates check an existing release before reusing it. After rolling back to 0.1.0 or 0.1.1, use the updater from the new archive as described in `docs/INSTALL.md`. The help text distinguishes product and extension updates. This release also removes an example and unused themes and expands third-party notices.
