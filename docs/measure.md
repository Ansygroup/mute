# Measured numbers

Every row comes from the measure workflow on a GitHub Actions runner, not from the owner device.

The rows before 2026-12-08T15:44Z measured a development server, which starts the Vite bundler: their idle RSS near 1.1 GB is the bundler, not Mute. Rows from that time on measure the production server, and the two are not comparable.

The Verdict column carries one of seven words and nothing else: `pass`, `fail`, `unmeasured-quota`, `unmeasured-over-budget`, `unmeasured-no-key`, `unmeasured-turn-failed`, `unmeasured-unknown`. A row with no verdict recorded says `unmeasured-unknown` rather than passing by silence. `unmeasured-turn-failed` is a measured row whose task turn did not finish: its numbers came from interrupted work, so they are recorded but never count as a pass. The Turn column beside it carries the turn status the row was judged on.

| When (UTC)        | main     | Mode        | Verdict                | Turn         | Boot to ready | Idle RSS after 5 min | Task peak RAM | Task peak CPU | Errors                                                                                                                            | Runner                                                                      |
| ----------------- | -------- | ----------- | ---------------------- | ------------ | ------------- | -------------------- | ------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 2026-12-08T10:41Z | 2e9e3dbf | development | unmeasured-unknown     | not recorded | 5095 ms       | 1101848 KB           | 1217340       | 80.9          | request_failed= 1                                                                                                                 | AMD EPYC 9V45 96-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-08T12:06Z | b42712c9 | development | unmeasured-unknown     | not recorded | 7056 ms       | 1090772 KB           | 1215892       | 81.0          | request_failed= 1                                                                                                                 | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-08T13:32Z | 81a1dda5 | development | unmeasured-unknown     | not recorded | 8341 ms       | 1102436 KB           | 1224392       | 71.4          | request_failed= 1                                                                                                                 | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-08T15:44Z | 87a1b3ef | production  | unmeasured-unknown     | not recorded | 4022 ms       | 270360 KB            | 371544        | 60.8          | request_failed= 1                                                                                                                 | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-08T16:28Z | 1733797c | production  | unmeasured-unknown     | not recorded | 5048 ms       | 261304 KB            | 360236        | 80.8          | request_failed= 1                                                                                                                 | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-10T10:17Z | 2e74ba7c | production  | unmeasured-unknown     | not recorded | 6208 ms       | 276556 KB            | 384572        | 54.4          | request_failed= 1                                                                                                                 | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-11T10:59Z | 2658626d | production  | unmeasured-unknown     | not recorded | 5033 ms       | 305508 KB            | 400836        | 83.0          | tool_schema= 4 turn_failed= 2 workspace_command_failed= 3                                                                         | Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz, 4 cores, 15.6 GB             |
| 2026-12-12T10:03Z | f6a78ce1 | production  | unmeasured-unknown     | not recorded | 7045 ms       | 299772 KB            | 405564        | 45.7          | ERROR=2 free_tier_choice_failed= 2 turn_failed= 2 workspace_command_failed= 3                                                     | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-12T11:43Z | db4f82e8 | production  | unmeasured-unknown     | not recorded | 5038 ms       | 302900 KB            | 400136        | 83.4          | ERROR=5 free_tier_choice_failed= 2 turn_failed= 3 workspace_command_failed= 2                                                     | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-15T10:42Z | 9648e9ff | production  | unmeasured-unknown     | not recorded | 6048 ms       | 299380 KB            | 404776        | 74.9          | turn_failed= 2                                                                                                                    | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-15T12:58Z | 16cb3c81 | production  | pass                   | not recorded | 5044 ms       | 282256 KB            | 393020        | 80.8          | turn_failed= 3                                                                                                                    | INTEL(R) XEON(R) PLATINUM 8573C, 4 cores, 15.6 GB                           |
| 2026-12-15T16:23Z | 7980ae28 | production  | pass                   | not recorded | 5036 ms       | 297104 KB            | 407012        | 64.4          | turn_failed= 3                                                                                                                    | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-15T16:23Z | 7980ae28 | development | pass                   | not recorded | 3025 ms       | 1091520 KB           | 1229580       | 154           | none                                                                                                                              | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB (google gemini-2.5-flash) |
| 2026-12-15T17:30Z | 670fd315 | production  | pass                   | not recorded | 5223 ms       | 301296 KB            | 405268        | 77.0          | ERROR=18 model_check_failed= 1 turn_failed= 8                                                                                     | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-15T17:30Z | 670fd315 | development | pass                   | not recorded | 4034 ms       | 1108920 KB           | 1247764       | 154.0         | none                                                                                                                              | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-15T18:36Z | 01f27dae | production  | pass                   | not recorded | 4023 ms       | 304932 KB            | 406508        | 63.8          | ERROR=2 model_check_failed= 1 turn_failed= 3                                                                                      | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-15T18:36Z | 01f27dae | development | pass                   | not recorded | 3018 ms       | 1092744 KB           | 1231272       | 157.0         | none                                                                                                                              | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-16T14:33Z | 7482316b | production  | pass                   | not recorded | 5042 ms       | 293236 KB            | 404312        | 90.4          | turn_failed= 3                                                                                                                    | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-16T14:33Z | 7482316b | development | pass                   | not recorded | 4038 ms       | 1101100 KB           | 1240152       | 155.0         | none                                                                                                                              | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-16T21:55Z | 6544ecca | production  | pass                   | not recorded | 6037 ms       | 298232 KB            | 405816        | 51.9          | turn_failed= 3                                                                                                                    | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-16T21:55Z | 6544ecca | development | pass                   | not recorded | 3024 ms       | 1091036 KB           | 1228152       | 154.0         | turn_failed= 1                                                                                                                    | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-17T09:30Z | b1afa879 | production  | pass                   | not recorded | 4241 ms       | 287772 KB            | 416544        | 74.1          | turn_failed= 2                                                                                                                    | AMD EPYC 9V45 96-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-17T09:30Z | b1afa879 | development | pass                   | not recorded | 3022 ms       | 1099836 KB           | 1248544       | 145.0         | none                                                                                                                              | AMD EPYC 9V45 96-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-18T09:17Z | e55652f8 | production  | pass                   | not recorded | 3022 ms       | 294284 KB            | 418860        | 81.5          | turn_failed= 2                                                                                                                    | AMD EPYC 9V45 96-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-18T09:17Z | e55652f8 | development | pass                   | not recorded | 3026 ms       | 1101052 KB           | 1249772       | 153.0         | none                                                                                                                              | AMD EPYC 9V45 96-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-19T08:57Z | 1e8a06c5 | production  | pass                   | not recorded | 3020 ms       | 289828 KB            | 417692        | 93.0          | turn_failed= 3                                                                                                                    | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-19T08:57Z | 1e8a06c5 | development | pass                   | not recorded | 3215 ms       | 1135612 KB           | 1284772       | 161.0         | none                                                                                                                              | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-19T10:55Z | 0f1cd866 | production  | unmeasured-turn-failed | failed       | 4035 ms       | 303008 KB            | 426924        | 105.0         | turn_failed= 2 workspace_command_failed= 1                                                                                        | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-19T10:55Z | 0f1cd866 | development | pass                   | succeeded    | 4037 ms       | 1090760 KB           | 1239080       | 151.0         | none                                                                                                                              | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-20T09:11Z | 14bfe8de | production  | pass                   | succeeded    | 3019 ms       | 315828 KB            | 418884        | 88.2          | ERROR=5 browser_bridge_failed= 1 compaction_fallback= 1 request_over_provider_limit= 1 turn_failed= 2 workspace_command_failed= 1 | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-20T09:11Z | 14bfe8de | development | pass                   | succeeded    | 3019 ms       | 483188 KB            | 623052        | 118.0         | failed_lines=1                                                                                                                    | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB                                  |
| 2026-12-21T09:56Z | 7fdf4b7a | production  | pass                   | succeeded    | 5036 ms       | 290200 KB            | 398840        | 89.5          | browser_bridge_failed= 1 turn_failed= 1                                                                                           | Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz, 4 cores, 15.6 GB             |
| 2026-12-21T09:56Z | 7fdf4b7a | development | fail                   | succeeded    | 4030 ms       | 481112 KB            | 620080        | 122.0         | failed_lines=1                                                                                                                    | Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz, 4 cores, 15.6 GB             |
| 2026-12-21T11:07Z | 66e9c65a | production  | pass                   | succeeded    | 5035 ms       | 309884 KB            | 416760        | 64.3          | turn_failed= 1                                                                                                                    | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-21T11:07Z | 66e9c65a | development | pass                   | succeeded    | 3031 ms       | 479672 KB            | 619072        | 125.0         | failed_lines=1                                                                                                                    | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-22T09:57Z | d3910778 | production  | pass                   | succeeded    | 4144 ms       | 297708 KB            | 415568        | 82.8          | turn_failed= 2 workspace_command_failed= 1                                                                                        | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |
| 2026-12-22T09:57Z | d3910778 | development | fail                   | succeeded    | 4032 ms       | 486840 KB            | 625932        | 127.0         | failed_lines=1                                                                                                                    | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB                           |

## Real turns

Every row is one live-turn run against a real provider, measured from the send to the painted reply. A run with no real reply is recorded as one, so the count beside the time cannot be read as a pass.

| When (UTC)        | main     | Provider | Model            | First reply | Settled  | Replies that answered |
| ----------------- | -------- | -------- | ---------------- | ----------- | -------- | --------------------- |
| 2026-12-21T11:46Z | 2ffb8cc1 | google   | gemini-2.5-flash | 1936 ms     | 2138 ms  | 3 of 3                |
| 2026-12-21T12:03Z | 190c907f | google   | gemini-2.5-flash | 2274 ms     | 2477 ms  | 3 of 3                |
| 2026-12-21T12:13Z | 74925149 | google   | gemini-2.5-flash | 1837 ms     | 2040 ms  | 3 of 3                |
| 2026-12-21T12:40Z | 0527914c | google   | gemini-2.5-flash | 3459 ms     | 3661 ms  | 3 of 3                |
| 2026-12-21T13:09Z | 94a004a3 | google   | gemini-2.5-flash | 2061 ms     | 2264 ms  | 3 of 3                |
| 2026-12-21T13:46Z | 67d404cc | google   | gemini-2.5-flash | 2166 ms     | 2369 ms  | 3 of 3                |
| 2026-12-21T14:00Z | 805ad58c | google   | gemini-2.5-flash | 2383 ms     | 2585 ms  | 3 of 3                |
| 2026-12-21T15:27Z | d8a168a4 | google   | gemini-2.5-flash | 2776 ms     | 2978 ms  | 3 of 3                |
| 2026-12-21T15:40Z | cdd5c9df | google   | gemini-2.5-flash | 2754 ms     | 2957 ms  | 3 of 3                |
| 2026-12-21T16:05Z | 4218b9e1 | google   | gemini-2.5-flash | 2636 ms     | 2838 ms  | 3 of 3                |
| 2026-12-21T19:11Z | 1e730be5 | google   | gemini-2.5-flash | 6818 ms     | 7023 ms  | 3 of 3                |
| 2026-12-21T19:33Z | 67d453b9 | google   | gemini-2.5-flash | 2044 ms     | 2246 ms  | 3 of 3                |
| 2026-12-21T20:47Z | 561a5e9f | google   | gemini-2.5-flash | 3264 ms     | 3466 ms  | 3 of 3                |
| 2026-12-21T21:19Z | f71b5b26 | google   | gemini-2.5-flash | 4479 ms     | 4680 ms  | 3 of 3                |
| 2026-12-21T21:57Z | 8229241c | google   | gemini-2.5-flash | 5089 ms     | 5292 ms  | 3 of 3                |
| 2026-12-21T22:26Z | 05136034 | google   | gemini-2.5-flash | 3982 ms     | 4184 ms  | 3 of 3                |
| 2026-12-21T23:36Z | c0e0fb99 | google   | gemini-2.5-flash | 3951 ms     | 4155 ms  | 3 of 3                |
| 2026-12-21T23:57Z | 7d843096 | google   | gemini-2.5-flash | 5152 ms     | 5354 ms  | 3 of 3                |
| 2026-12-22T00:21Z | 21055868 | google   | gemini-2.5-flash | 2638 ms     | 2839 ms  | 3 of 3                |
| 2026-12-22T00:43Z | b97f8115 | google   | gemini-2.5-flash | 5441 ms     | 5644 ms  | 3 of 3                |
| 2026-12-22T01:22Z | cf3d6cce | google   | gemini-2.5-flash | 1947 ms     | 2149 ms  | 3 of 3                |
| 2026-12-22T01:52Z | 75ef27c8 | google   | gemini-2.5-flash | 3445 ms     | 3648 ms  | 2 of 3                |
| 2026-12-22T02:20Z | 88d2552b | google   | gemini-2.5-flash | 9170 ms     | 9372 ms  | 3 of 3                |
| 2026-12-22T03:26Z | 0e9fc084 | google   | gemini-2.5-flash | 9596 ms     | 9801 ms  | 3 of 3                |
| 2026-12-22T04:03Z | 8f680230 | google   | gemini-2.5-flash | 2145 ms     | 2354 ms  | 3 of 3                |
| 2026-12-22T04:58Z | e8eaa61a | google   | gemini-2.5-flash | 4776 ms     | 4979 ms  | 3 of 3                |
| 2026-12-22T05:22Z | 1c06b095 | google   | gemini-2.5-flash | 5592 ms     | 5873 ms  | 3 of 3                |
| 2026-12-22T05:46Z | f1d2f561 | google   | gemini-2.5-flash | 2568 ms     | 2771 ms  | 3 of 3                |
| 2026-12-22T11:30Z | c9774feb | google   | gemini-2.5-flash | 2273 ms     | 2476 ms  | 3 of 3                |
| 2026-12-22T11:48Z | 1c92e55b | google   | gemini-2.5-flash | 11999 ms    | 12408 ms | 3 of 3                |
| 2026-12-22T12:35Z | 3c0822b7 | google   | gemini-2.5-flash | 2385 ms     | 2586 ms  | 3 of 3                |
| 2026-12-22T13:07Z | 178b4f8b | google   | gemini-2.5-flash | 2756 ms     | 2957 ms  | 3 of 3                |
| 2026-12-22T13:22Z | 08d016b9 | google   | gemini-2.5-flash | 4377 ms     | 4581 ms  | 3 of 3                |
| 2026-12-22T14:14Z | d7febca7 | google   | gemini-2.5-flash | 2750 ms     | 2953 ms  | 3 of 3                |
| 2026-12-22T14:31Z | ff42b382 | google   | gemini-2.5-flash | 2255 ms     | 2458 ms  | 3 of 3                |
| 2026-12-22T14:42Z | efc354f5 | google   | gemini-2.5-flash | 10149 ms    | 10353 ms | 3 of 3                |
| 2026-12-22T14:59Z | ae5b0a7d | google   | gemini-2.5-flash | 2272 ms     | 2475 ms  | 3 of 3                |
| 2026-12-22T15:17Z | 83be33a7 | google   | gemini-2.5-flash | 3488 ms     | 3694 ms  | 3 of 3                |
| 2026-12-22T16:00Z | 0ddd4fb8 | google   | gemini-2.5-flash | 3983 ms     | 4185 ms  | 3 of 3                |
| 2026-12-22T16:45Z | 4e947f8d | google   | gemini-2.5-flash | 2447 ms     | 2649 ms  | 3 of 3                |
| 2026-12-22T17:28Z | 5ed40e77 | google   | gemini-2.5-flash | 6121 ms     | 6325 ms  | 3 of 3                |
| 2026-12-22T17:57Z | 923cbd28 | google   | gemini-2.5-flash | 10800 ms    | 11004 ms | 3 of 3                |
| 2026-12-22T18:21Z | 234553c6 | google   | gemini-2.5-flash | 2080 ms     | 2283 ms  | 3 of 3                |
| 2026-12-22T18:40Z | 75e6c2a7 | google   | gemini-2.5-flash | 2862 ms     | 3064 ms  | 3 of 3                |
| 2026-12-22T18:53Z | 0678bf5e | google   | gemini-2.5-flash | 4274 ms     | 4477 ms  | 3 of 3                |
| 2026-12-22T20:44Z | 3ad121f3 | google   | gemini-2.5-flash | 2049 ms     | 2251 ms  | 3 of 3                |
| 2026-12-22T20:58Z | 4a332f8a | google   | gemini-2.5-flash | 7445 ms     | 7648 ms  | 3 of 3                |
| 2026-12-22T22:21Z | 6d4d789e | google   | gemini-2.5-flash | 2140 ms     | 2346 ms  | 3 of 3                |
| 2026-12-22T22:55Z | 2e54c0e3 | google   | gemini-2.5-flash | 6954 ms     | 7157 ms  | 3 of 3                |
| 2026-12-22T23:22Z | 8e256b7c | google   | gemini-2.5-flash | 1730 ms     | 1931 ms  | 3 of 3                |
| 2026-12-22T23:42Z | cfc30cfe | google   | gemini-2.5-flash | 6622 ms     | 6825 ms  | 3 of 3                |
| 2026-12-23T00:39Z | 6baa4428 | google   | gemini-2.5-flash | 2687 ms     | 2891 ms  | 3 of 3                |
| 2026-12-23T00:52Z | c316c57c | google   | gemini-2.5-flash | 2347 ms     | 2549 ms  | 3 of 3                |
| 2026-12-23T01:07Z | 8ee2320a | google   | gemini-2.5-flash | 2144 ms     | 2346 ms  | 3 of 3                |
| 2026-12-23T01:22Z | 0cce8824 | google   | gemini-2.5-flash | 4783 ms     | 4994 ms  | 3 of 3                |
| 2026-12-23T01:36Z | e6b42385 | google   | gemini-2.5-flash | 2479 ms     | 2684 ms  | 3 of 3                |
| 2026-12-23T01:54Z | 6dac886c | google   | gemini-2.5-flash | 4939 ms     | 5143 ms  | 3 of 3                |
| 2026-12-23T02:06Z | 18e13969 | google   | gemini-2.5-flash | 1828 ms     | 2029 ms  | 3 of 3                |
| 2026-12-23T02:19Z | 4c4773b5 | google   | gemini-2.5-flash | 2676 ms     | 2879 ms  | 3 of 3                |
| 2026-12-23T02:30Z | 7d4d0c67 | google   | gemini-2.5-flash | 4267 ms     | 4469 ms  | 3 of 3                |
| 2026-12-23T02:57Z | 0705d764 | google   | gemini-2.5-flash | 3220 ms     | 3423 ms  | 3 of 3                |
| 2026-12-23T03:15Z | 16904664 | google   | gemini-2.5-flash | 3065 ms     | 3268 ms  | 3 of 3                |
| 2026-12-23T03:30Z | 287177da | google   | gemini-2.5-flash | 1958 ms     | 2161 ms  | 3 of 3                |
| 2026-12-23T04:10Z | 79ddcb5f | google   | gemini-2.5-flash | 2183 ms     | 2386 ms  | 3 of 3                |
| 2026-12-23T04:43Z | 05004d5b | google   | gemini-2.5-flash | 5530 ms     | 5735 ms  | 3 of 3                |
| 2026-12-23T05:26Z | 20ab3a4b | google   | gemini-2.5-flash | 2153 ms     | 2355 ms  | 3 of 3                |
| 2026-12-23T05:52Z | 29484273 | google   | gemini-2.5-flash | 2115 ms     | 2317 ms  | 3 of 3                |

## First-run gaps found by the harness

Every row is a step of a first run on an installed build that failed, in the order the check reached
it, and where the defect was. The check is `scripts/first-run-chat-windows.mjs`; a row here is a
thing a person would have hit on that build, not a flake.

| When (UTC)        | Build   | Step the check failed at            | What the app showed                                                                                     | Where the defect was                                                                                                     | Fixed by |
| ----------------- | ------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------- |
| 2026-12-21T14:18Z | 0.10.19 | drive the window and read a reply   | "Mute needs a key before it can answer. A free one from Groq takes a minute..."                         | the check still pressed the free choice #1039 removed                                                                    | #1043    |
| 2026-12-21T16:45Z | 0.10.20 | open Settings > Models              | the key screen offered one control, "Connect a key"                                                     | the check pressed the label #1044 removed                                                                                | #1046    |
| 2026-12-21T17:02Z | 0.10.20 | wait for the composer after the key | the form closed, the page was rebuilding                                                                | the check read the composer once instead of waiting for it                                                               | #1046    |
| 2026-12-21T17:12Z | 0.10.20 | the chat after the key              | the chat still asked for a key                                                                          | a key does not choose a model, and the check never picked one                                                            | #1046    |
| 2026-12-21T17:40Z | 0.10.20 | the app offers a model to choose    | saving the key left the app on Settings > General                                                       | the check looked for model options on the page the save left behind                                                      | #1046    |
| 2026-12-21T17:53Z | 0.10.20 | the app offers a model to choose    | Settings > General again, after loading /settings/models by URL                                         | the app's router keeps General; only the sidebar link reaches the models page                                            | #1046    |
| 2026-12-21T18:10Z | 0.10.20 | the app offers a model to choose    | Settings > General, with the sidebar showing Models                                                     | the check pressed an anchor; the sidebar item is a button that switches section                                          | #1046    |
| 2026-12-21T20:48Z | 0.10.21 | the app offers a model to choose    | the Models section, with the connection and the model in use, no "Add connection"                       | the check waited for the empty state's label, which a saved key removes                                                  | #1049    |
| 2026-12-21T21:18Z | 0.10.21 | the app offers a model to choose    | the key was accepted and the models section showed no model in use                                      | the free tier kept the selection; a pasted key was never selected                                                        | #1050    |
| 2026-12-22T00:41Z | 0.10.22 | the app offers a model to choose    | "Models When you talk to Mute, it uses no model yet." beside the saved Google key                       | Google publishes no default model, so nothing was ever selected                                                          | #1057    |
| 2026-12-22T05:01Z | 0.10.24 | the app offers a model to choose    | "Models When you talk to Mute, it uses no model yet." after the key, the model and the free-tier answer | answering the free-tier question read the acknowledgement from the render it was created in, so the answer saved nothing | #1064    |

## The first run that passed

The rows above are failures. This is the run where the whole walk finished, so the next person can see the
check is not still red and what it looked like when it was green.

| When (UTC)        | Build   | Check commit | Run         | What the app did                                                                                                                                               |
| ----------------- | ------- | ------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-22T17:32Z | 0.10.25 | 30c19e50     | 51124193703 | opened Settings > Models from "Add a key", took the key, took Gemini 2.5 Flash, answered the free-tier question, and answered "Done. Hello!" in its own window |
| 2026-12-23T13:59Z | 0.10.25 | 35345a04     | 51350093815 | the same walk on the next day's main: "Add a key", the key, Gemini 2.5 Flash, the free-tier answer, and "Done. Hello!" in its own window                       |

Every step of the job is green, and the artifact `release-verify-mute-v0.10.25` holds `reply.txt` (21 bytes), the
app's own `startup.log`, `engine.log` and `postgres.log`, and `wsl.txt`. The installer was the published
0.10.25 build, made from 45d1d2d2; the check and the driver came from 30c19e50, so this is the published
build driven by the current check, not a build of that commit.

The 2026-12-23 run drove the same installer with main at 35345a04. Its `summary.txt` names the release
source (45d1d2d2) and the check commit, so the artifact says which check drove which build without a
job log (#1178).

## What the failures before it were

Fifty of this workflow's first fifty-one runs have failed, all of them before 2026-12-22T17:32Z,
and a red run in that window was being read as "the installed build cannot answer". It was not. The
earliest runs failed in the workflow's own install-and-start and send steps, which the driver
replaced (#983), and run 51101418187 failed at "Record the WSL state of this runner", which gated
the check until #1087 made the probe report-only. The rest are the rows above. Of those eleven
rows, eight are the check reading a screen that had changed under it, and three are the app: a
pasted key was never selected (#1050), Google published no default model (#1057), and the
free-tier answer did not save the choice (#1064).

The app defect that mattered shipped in a build, and the release manifest names the build. 0.10.24
was built from 8f680230, before #1064 (f1d2f561); 0.10.25 from 45d1d2d2, after it. That is the
whole difference between the two installers: the same `windows-build` workflow, the same packaging,
an older commit. Run 50977195737 stopped where that defect lives, at "the app offers a model to
choose", with the section still saying "it uses no model yet". The earlier 0.10.24 run,
50972210022, stopped a step before it, on the check reading a "Current model:" label that the
closed panel does not show.

A pass here means the published installer works on a runner that already had WSL. It does not mean
Windows works: the WSL install path is still unproven, for the reason in the next section.

## What this check cannot answer

The job proves the installed build on a clean Windows runner: the window opens, the engine and its database come up, the 3 GB runtime is fetched and joined, the app takes a key, offers a model, and answers a first message. It does not prove the surfaces that need WSL.

This job never installs WSL. `desktop/runtime/windows.mjs` runs `wsl.exe --install` through `Start-Process -Verb RunAs`, which raises an elevation prompt, and Windows needs a restart before WSL can start (`desktop/main/main.mjs` tells the person to restart their PC). A job has nobody to answer the prompt and it dies with the runner, so the install path cannot be exercised here at all. The GitHub Windows image ships WSL already enabled, which is why the app never asked for it in run 50977195737; the "Record the WSL state of this runner" step writes what the runner really has into the artifact, so a later run cannot be read as proof of the install path. The 2026-12-23 artifact records what that state is: `wsl --list --verbose` says no installed distributions, both features read Enabled, and the runtime still prepared. The case that stays untested is a machine where the WSL feature itself is off, which is the one that needs `wsl.exe --install` through an elevation prompt and a restart.

Nothing here proves a signed installer. The published builds are unsigned: `signing.mode` is `unsigned` in the release manifest and `deployment/release/signing.txt` is empty, so a green says the published unsigned installer works and says nothing about the build a signing identity would produce.

The browser, computer-use and workspace surfaces therefore stay unverified by CI. They are checked by hand on a real Windows machine, and a row belongs in the table above when that check finds something.

## The macOS voice check has not run

`macos-voice-smoke` was dispatched three times on 2026-12-23, at 14:11:13Z (run 51352573578), 14:41:00Z (run 51358833723) and 14:51:31Z (run 51361055148). Each time the guest-image job built the Apple Silicon images on ubuntu-24.04-arm and uploaded them. Each time the `installed-voice` job on macos-15 was cancelled without reaching a first step: runner_id 0, zero steps, no log blob, 16, 20 and 24 minutes after it was ready.

So the workflow is not what failed. Everything that could run, ran. What has not happened is a macOS machine being offered to this repository. Two candidates, neither settled from here: macos-15 capacity in this org, or something outside the workflow cancelling a queued job. The org audit log is not readable with the token this work had (404), so the difference cannot be settled from here, and a fourth dispatch was not made.
| 2026-12-23T01:52Z | c316c57c | production | pass | succeeded | 3019 ms | 299452 KB | 419220 | 88.0 | turn_failed= 2 workspace_command_failed= 2 | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB |
| 2026-12-23T01:52Z | c316c57c | development | fail | succeeded | 3020 ms | 492944 KB | 632588 | 116.0 | failed_lines=1 | Intel(R) Xeon(R) 6975P-C, 4 cores, 15.3 GB |
| 2026-12-23T09:51Z | 9172d097 | production | pass | succeeded | 5044 ms | 298536 KB | 419600 | 88.9 | browser_bridge_failed= 1 turn_failed= 1 | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB |
| 2026-12-23T09:51Z | 9172d097 | development | pass | succeeded | 4037 ms | 483516 KB | 621448 | 128.0 | failed_lines=1 | AMD EPYC 7763 64-Core Processor, 4 cores, 15.6 GB |
| 2026-12-24T06:54Z | 581260d7 | production | pass | succeeded | 5037 ms | 308352 KB | 411500 | 68.9 | browser_bridge_failed= 1 | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB |
| 2026-12-24T06:54Z | 581260d7 | development | pass | succeeded | 3027 ms | 474128 KB | 614568 | 126.0 | failed_lines=1 | AMD EPYC 9V74 80-Core Processor, 4 cores, 15.6 GB |
