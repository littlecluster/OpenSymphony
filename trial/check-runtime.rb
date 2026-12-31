# Exercise the real wrapper in a disposable tree. Docker is a recorder only.
require 'fileutils'
require 'open3'
require 'tmpdir'

Dir.mktmpdir('runtime-') do |dir|
  root = File.realpath(dir)
  host = File.join(root, 'trial')
  state = File.join(root, 'var/trial')
  work = File.join(state, 'control/workspaces/DEMO-1')
  runtime = File.join(state, 'runtime/package/vendor/aarch64-unknown-linux-musl')
  home = File.join(state, 'tmp/homes-test/builder')
  FileUtils.mkdir_p([host, work, "#{runtime}/bin", "#{home}/.local/share/opensymphony-mac-trial/codex"])
  FileUtils.cp(File.join(__dir__, 'runtime.rb'), host)
  wrapper = File.read(File.join(__dir__, 'codex'))
  raise 'Update the Docker fixture' unless wrapper.sub!('docker=/usr/local/bin/docker', 'docker="$FIXTURE/docker"')
  File.write("#{host}/codex", wrapper)
  File.write("#{root}/docker", <<~'SH')
    #!/bin/sh
    if test -f "$FIXTURE/pause" && test "$1" = run; then
      test "$2" = --name || exit 1
      echo "$3" > "$FIXTURE/active"
      i=0
      while test "$i" -lt 100; do
        test ! -f "$FIXTURE/end" || exit 0
        sleep 0.05
        i=$((i + 1))
      done
      exit 1
    fi
    if test "$1" = kill; then
      test "$2" = "$(cat "$FIXTURE/active")" || exit 1
      # The first stop races startup.
      if test ! -f "$FIXTURE/attempt"; then
        touch "$FIXTURE/attempt"
        exit 1
      fi
      touch "$FIXTURE/end"
      exit 0
    fi
    case "$*" in
      'image inspect --format {{.Id}} node:20') cat "$FIXTURE/image" ;;
      'container ls -a --filter name=^/trial-'*) test -f "$FIXTURE/end" && test ! -f "$FIXTURE/lost" ;;
      'run '*) printf '%s\n' "$@" >> "$FIXTURE/record" ;;
      *) exit 1 ;;
    esac
  SH
  binary = "#{runtime}/bin/codex"
  File.write(binary, 'fixture')
  FileUtils.chmod(0700, ["#{root}/docker", binary])
  image = 'sha256:' + 'a' * 64
  File.write("#{root}/image", image)
  pin = "#{state}/runtime.pin"
  env = { 'HOME' => home, 'FIXTURE' => root, 'PATH' => '/usr/bin:/bin', 'TRIAL_ISSUE' => 'DEMO-1',
          'TRIAL_EFFORT' => 'medium', 'OPENSYMPHONY_MODEL' => 'fixture' }
  run = lambda do |*args|
    Open3.capture3(env, '/bin/sh', "#{host}/codex", *args, chdir: work, unsetenv_others: true)
  end
  candidate, error, status = run.call('inspect-runtime')
  raise error unless status.success? && candidate.match?(/\Acandidate-v1 #{image} sha256:[0-9a-f]{64}\n\z/)
  raise 'Inspection created a pin or ran Docker' if File.exist?(pin) || File.exist?("#{root}/record")
  check = lambda do |expected, reason|
    File.write("#{root}/record", '')
    _, message, result = run.call('app-server', '--stdio')
    log = File.readlines("#{root}/record", chomp: true)
    raise "Unexpected #{reason} result: #{message}" unless result.success? == expected && message.include?(reason)
    if expected
      raise 'Expected one pinned offline invocation' unless log.count('run') == 1 && log.include?('--pull=never') &&
        log.include?('none') && log.include?(image) && !log.include?('node:20')
    else
      raise 'An unverified run reached Docker' unless log.empty?
    end
  end
  check.call(false, 'Missing reviewed')
  File.write(pin, candidate, perm: 0600)
  check.call(false, 'Unreviewed')
  File.write(pin, candidate.sub('candidate-v1', 'reviewed-v1'))
  check.call(true, '')
  File.write("#{root}/image", 'sha256:' + 'b' * 64)
  check.call(false, 'changed image')
  File.write("#{root}/image", image)
  File.write(binary, 'changed')
  check.call(false, 'changed image')
  File.write(binary, 'fixture')
  File.write("#{runtime}/bin/.extra", 'unexpected')
  check.call(false, 'changed image')
  File.unlink("#{runtime}/bin/.extra")
  File.symlink(binary, "#{runtime}/alias")
  check.call(false, 'Unexpected Codex runtime entry')
  File.unlink("#{runtime}/alias")
  check.call(true, '')
  flag = File.join(state, 'STOP')
  File.write(flag, 'Withdrawn')
  check.call(false, 'Trial stopped before launch')
  File.unlink(flag)
  require 'timeout'
  approval = File.join(state, 'launch.json')
  File.write(approval, 'reviewed')
  require 'digest'
  watch_env = env.merge('TRIAL_PROJECT_SHA256' => Digest::SHA256.file(approval).hexdigest)
  File.write("#{root}/pause", '')
  %w[hard stop lost approval].each do |cause|
    Open3.popen3(watch_env, '/usr/bin/ruby', "#{host}/runtime.rb", 'watch', "#{root}/docker",
                 '--rm', unsetenv_others: true) do |_, _, errors, child|
      Timeout.timeout(4) do
        sleep 0.02 until File.file?("#{root}/active")
        File.write("#{root}/lost", '') if cause == 'lost'
        if cause == 'hard'
          Process.kill('KILL', child.pid)
          raise 'Watcher survived SIGKILL' unless child.value.signaled?
          sleep 0.02 until File.file?("#{root}/end")
        else
          File.write(cause == 'approval' ? approval : flag, 'withdrawn')
          raise 'Withdrawal ignored' if child.value.success?
        end
        marker = File.join(state, 'active-worker')
        if cause == 'lost'
          raise 'Unknown shutdown accepted' unless errors.read.include?('shutdown unconfirmed') && File.file?(marker)
          File.unlink(flag)
          check.call(false, 'Worker still active')
          File.unlink("#{root}/lost")
          File.unlink(marker)
        else
          raise 'Withdrawal ignored' unless errors.read.include?('Trial stopped during work')
          raise 'Worker still active' if File.exist?(marker)
        end
        raise 'New session affected' unless File.read("#{root}/active").strip.match?(/\Atrial-[a-f0-9]{32}\z/)
        %w[active attempt end].each { |name| File.unlink("#{root}/#{name}") }
      end
    end
    File.unlink(flag) if File.exist?(flag)
  end
  puts 'Stopped before launch, during work and after SIGKILL. Changed approval held. Retried only the stop.'
  puts 'Pinned start and repeat passed. Missing/unreviewed pin, changed image, changed binary, hidden file and symlink held.'
end
