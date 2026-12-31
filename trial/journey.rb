# This file runs on the trusted Mac. Plans describe checks and never supply commands.
require 'securerandom'
require 'find'
require 'yaml'

module Journey
  module_function

  ENVIRONMENT = { 'PATH' => '/opt/homebrew/opt/node@20/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
                  'LANG' => 'en_US.UTF-8', 'GIT_CONFIG_NOSYSTEM' => '1', 'GIT_CONFIG_GLOBAL' => '/dev/null',
                  'GIT_NO_REPLACE_OBJECTS' => '1' }.freeze

  class UniqueFields < Hash
    def []=(key, value)
      abort 'Duplicate JSON field' if key?(key)
      super
    end
  end

  def plan(state, record, source)
    page = File.expand_path(record.fetch('walkthrough'), state)
    abort 'Unsafe review path' unless File.realpath(page) == page && page.start_with?(state + '/') && File.file?(page)
    checker = File.join(state, 'verifier')
    abort 'Missing or changed independent verifier' unless File.file?(checker) && File.realpath(checker) == checker &&
      File.executable?(checker) && File.stat(checker).owned? && (File.stat(checker).mode & 0022).zero? &&
      Digest::SHA256.file(checker).hexdigest == record['checker_sha256']
    bytes, _, status = Open3.capture3(ENVIRONMENT, 'node', File.join(__dir__, 'check-plan.mjs'),
                                      '--json', source, page, chdir: state, unsetenv_others: true)
    abort 'Check the plan and walkthrough with trial/check-plan.mjs before launching' unless status.success?
    tests = JSON.parse(bytes)
    ids = record['ticket_by_issue']
    abort 'Missing or mismatched planned checks' unless tests['schema'] == 'journey-tests.v1' &&
      tests['sourceSHA256'] == record['source_sha256'] && tests['revision'] == record['revision'] &&
      ids.is_a?(Hash) && ids.keys.all? { |i| i.match?(/\A[A-Z][A-Z0-9_]*-[1-9]\d*\z/) } &&
      ids.values.sort == tests.fetch('promises').map { |p| p.fetch('ticket') }.uniq.sort
    tests.merge('ticket_by_issue' => ids, 'checker_sha256' => record['checker_sha256'],
                'review_sha256' => Digest::SHA256.file(page).hexdigest)
  end

  def ticket_checks(scope, issue)
    tests = scope.fetch('tests')
    owner = tests.fetch('ticket_by_issue')[issue]
    checks = tests.fetch('checks').select { |row| row.fetch('owner') == owner }
    abort "No planned checks for #{issue}" if checks.empty?
    checks
  end

  def clean_candidate(path, commit)
    abort 'Expected a separate clean candidate checkout' unless commit.match?(/\A[0-9a-f]{40}\z/) &&
      File.directory?(File.join(path, '.git')) && File.realpath(File.join(path, '.git')) == File.join(path, '.git')
    git = lambda do |*args|
      out, _, result = Open3.capture3(ENVIRONMENT, '/usr/bin/git', '-C', path, *args, unsetenv_others: true)
      abort 'Cannot verify candidate' unless result.success?
      out
    end
    abort 'Wrong or dirty combined candidate' unless git.call('rev-parse', 'HEAD').strip == commit &&
      git.call('ls-files', '-v', '-z').split("\0").all? { |x| x.start_with?('H ') } &&
      git.call('status', '--porcelain', '--ignored', '--untracked-files=all').empty?
  end

  def files(path, workspace: false)
    entries = {}
    Find.find(path) do |file|
      next if file == path
      name = file.delete_prefix(path + '/')
      Find.prune if name == '.git'
      if %w[.opensymphony .opensymphony.after_create.json].include?(name)
        abort 'Worker metadata in product checkout' unless workspace
        Find.prune
      end
      stat = File.lstat(file)
      next if stat.directory?
      abort 'Unsafe file in test candidate' unless stat.file?
      entries[name] = [stat.mode & 0100, Digest::SHA256.file(file).hexdigest]
    end
    entries
  end

  def fingerprint(entries)
    digest = Digest::SHA256.new
    entries.each { |name, signature| digest << JSON.generate([name, *signature]) }
    digest.hexdigest
  end

  # A dependent ticket may supersede its verified prerequisite. Never
  # choose a winner between independent edits by relying on ticket order.
  def assembled_files(seed, reports)
    by_run = reports.to_h { |r| [r.fetch('run_id'), r] }
    abort 'Repeated ticket proof' unless by_run.size == reports.size
    writes = Hash.new { |hash, name| hash[name] = {} }
    by_run.each do |id, report|
      report.fetch('changes').each { |name, value| writes[name][id] = value }
    end
    reports.each do |report|
      prior = report['predecessor_run']
      seen = {}
      while prior
        abort 'Verified prerequisite changed. Recheck dependent work.' if seen[prior] || !by_run.key?(prior)
        seen[prior] = true
        report['changes'].each_key { |name| writes[name].delete(prior) }
        prior = by_run[prior]['predecessor_run']
      end
    end
    expected = seed.dup
    writes.each do |name, versions|
      abort "Conflicting verified changes to #{name}. Recheck the resolution." unless versions.values.uniq.size == 1
      expected[name] = versions.values.first
    end
    expected.compact
  end

  # An after_run hook can fail or time out without failing the scheduler. Invalidate
  # prior proof at start. Only a fresh independent pass can replace the pending state.
  def latest(state, id)
    abort 'Unsafe issue ID' unless id.match?(/\A[A-Z][A-Z0-9_]*-[1-9]\d*\z/)
    File.join(state, "#{id}.latest.json")
  end

  def record_latest(state, id, result = {})
    path = latest(state, id)
    tmp = path + '.' + SecureRandom.hex(12)
    File.open(tmp, 'wx', 0600) { |out| out.puts JSON.generate(result) }
    yield if block_given?
    File.rename(tmp, path)
  end

  # Apply the same rules on first verification and when reloading a saved result.
  def failed_checks(checks, rows)
    abort 'Missing, duplicate or unplanned results' unless rows.is_a?(Array) && rows.all? { |r| r.is_a?(Hash) && r['id'].is_a?(String) } &&
      rows.map { |r| r['id'] }.sort == checks.map { |c| c['id'] }.sort
    checks.reject do |c|
      row = rows.find { |r| r['id'] == c['id'] }
      row['tests'].is_a?(Integer) && row['tests'].positive? && row['skipped'].eql?(0) &&
        row['status'] == 'pass' && row['observed'] == c['expected']
    end
  end

  def receipt(state, scope, questions, id)
    pointer = latest(state, id)
    abort "No current ticket proof for #{id}" unless File.file?(pointer)
    ref = JSON.parse(TrialApproval.read_file(pointer), object_class: UniqueFields)
    abort "No current ticket proof for #{id}" unless ref['run_id'].to_s.match?(/\A[a-f0-9]{32}\z/)
    raw = TrialApproval.read_file(File.join(state, "verification-#{ref['run_id']}.json"))
    report = JSON.parse(raw, object_class: UniqueFields)
    abort "Stale or failed ticket proof for #{id}" unless Digest::SHA256.hexdigest(raw) == ref['sha256'] &&
      report['changes'].is_a?(Hash) && report['source_sha256'] == scope.fetch('source_sha256') &&
      report['run_id'] == ref['run_id'] && report['issue'] == id && report['passed'] == true &&
      report['decision_sha256'] == scope['decision_sha256'] && report['checker_sha256'] == scope.dig('tests','checker_sha256') &&
      report['project'] == JSON.parse(TrialApproval.read_file(File.join(state,'project.json'))).fetch('id') &&
      report['decisions'] == questions.select { |q| q['issues'].include?(id) } &&
      failed_checks(ticket_checks(scope, id), report['results']).empty?
    report.merge('report_sha256' => ref.fetch('sha256'))
  end

  def stopped_run(path, ticket, final: false, original: path)
    root = File.join(path, '.opensymphony')
    abort 'Unsafe worker record' unless File.realpath(root) == root
    run = JSON.parse(TrialApproval.read_file(File.join(root, 'run.json')), object_class: UniqueFields)
    completed = run['status'] == 'succeeded' && !run['pending_retry']
    if final
      # After a normal exit the scheduler can rewrite run.json to queue a continuation.
      completed ||= run.values_at('status', 'pending_retry', 'retry_reason', 'retry_error') ==
        ['preparation_failed', true, 'continuation', nil]
      hooks = run.fetch('hooks', []).select { |hook| hook['kind'] == 'after_run' }
      completed &&= hooks.size == 1 && hooks.first['status'] == 'succeeded'
    end
    abort 'Worker did not complete successfully' unless completed && run['harness_stopped'] == true &&
      run['issue_id'] == ticket.fetch('id') && run['identifier'] == File.basename(path) &&
      run['workspace_path'] == original && run['run_id'].is_a?(String) && !run['run_id'].empty?
    run['run_id']
  end

  def check_wait(folder)
    path = File.join(folder, '.opensymphony/worker-disposition.json')
    return unless File.exist?(path) || File.symlink?(path)
    disposition = JSON.parse(TrialApproval.read_file(path), object_class: UniqueFields)
    abort 'Pending worker decision' unless disposition['schema_version'] == 1 && disposition['status'] == 'waiting' &&
      %w[checks review].include?(disposition['waiting_for']) && !disposition['reason'].to_s.strip.empty?
  end

  # The host runs after_run before the scheduler has recorded the outcome. Recheck
  # both sources when reusing the proof, even if the scheduler reports no wait.
  def check_completed_run(state, report, allow_retained: false)
    spaces = File.join(state, 'control/workspaces')
    current = File.join(spaces, report.fetch('issue'))
    saved = File.join(state, 'retained', report.fetch('issue'))
    path = current
    if File.exist?(saved) || File.symlink?(saved)
      abort 'Ambiguous retained work' unless allow_retained && !File.exist?(current) && !File.symlink?(current)
      path = saved
    end
    check_wait(path)
    ledger = File.join(spaces, '.opensymphony-orchestrator-state.json')
    dispatch = JSON.parse(TrialApproval.read_file(ledger), object_class: UniqueFields).fetch('dispatch')
    key = report.fetch('ticket').fetch('id')
    cap = YAML.safe_load(TrialApproval.read_file(File.join(__dir__, 'model-policy.yaml'))).fetch('limits').fetch('max_tokens_per_issue')
    if dispatch.key?(key)
      entry = dispatch.fetch(key)
    else
      # Terminal cleanup can remove a completed ticket's ledger entry. Only a
      # retained copy can use the host's record taken before that cleanup.
      abort 'Missing completed run' unless path == saved
      snapshot = JSON.parse(TrialApproval.read_file(saved_run(state, report)), object_class: UniqueFields)
      abort 'Retained run changed' unless snapshot.fetch('identity') == run_identity(path, report)
      entry = snapshot.fetch('entry')
    end
    limit = report['run_limit']
    used = entry.dig('usage', 'total_tokens')
    wait = entry['wait']
    abort 'Unresolved scheduler wait' unless [1, 2].include?(limit) &&
      entry['launching'] == false && entry['wait_state_unconfirmed'] == false &&
      entry['unsettled_run'].nil? && entry['unsettled_baseline'].nil? &&
      entry['last_run_finished_at'].is_a?(Integer) && entry['last_run_finished_at'].positive? &&
      entry['failed_runs'] == 0 && entry['unverified_runs'] == 0 && entry.dig('usage', 'model_runs').eql?(limit) &&
      used.is_a?(Integer) && used >= 0 && (cap.nil? || used < cap) &&
      (wait.nil? || %w[checks review].include?(wait['reason']) ||
       wait.values_at('reason', 'tracker_state', 'detail') == ['budget_exhausted', 'todo', "#{limit} of #{limit} runs used"])
    run = stopped_run(path, report.fetch('ticket'), final: true, original: current)
    abort 'Worker run changed' unless run == report.fetch('worker_run')
    entry
  end

  def saved_run(state, report)
    File.join(state, "settled-#{report.fetch('run_id')}.json")
  end

  def run_identity(path, report)
    raw = TrialApproval.read_file(File.join(path, '.opensymphony/run.json'))
    report.slice('issue', 'run_id', 'report_sha256').merge('worker_sha256' => Digest::SHA256.hexdigest(raw))
  end

  # Run under the scheduler lock. Never invent or modify a scheduler entry.
  def save_run(state, id)
    check_idle(state)
    scope, questions = TrialApproval.decision(state)
    report = receipt(state, scope, questions, id)
    entry = check_completed_run(state, report)
    path = File.join(state, 'control/workspaces', id)
    abort 'Product changed since verification' unless fingerprint(files(path, workspace: true)) == report['product_sha256']
    # A restart can reschedule a check and change its timer and display text.
    saved = entry.slice('launching', 'wait_state_unconfirmed', 'last_run_finished_at', 'failed_runs', 'unverified_runs')
    saved['usage'] = entry.fetch('usage').slice('model_runs', 'total_tokens')
    wait = entry['wait']
    saved['wait'] = wait.slice('reason', 'tracker_state') if wait
    saved['wait']['detail'] = wait['detail'] if wait && wait['reason'] == 'budget_exhausted'
    payload = { 'identity' => run_identity(path, report), 'entry' => saved }
    file = saved_run(state, report)
    abort 'Launch changed before saving run' unless TrialApproval.authorised(state).last == report.fetch('launch_sha256')
    abort 'Trial stopped' if File.exist?(File.join(state, 'STOP'))
    File.open(file, 'wx', 0600) { |out| out.puts JSON.generate(payload); out.fsync } unless File.exist?(file)
    abort 'Saved run differs' unless JSON.parse(TrialApproval.read_file(file), object_class: UniqueFields) == payload
  end

  def check_idle(state, wait: false)
    marker = File.join(state, 'active-worker')
    # The scheduler kills its wrapper immediately before the single after_run hook.
    if wait
      deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 5
      while File.file?(marker) && !File.symlink?(marker) && Process.clock_gettime(Process::CLOCK_MONOTONIC) < deadline
        abort 'Verification stopped' if File.exist?(File.join(state, 'STOP'))
        abort 'Launch changed during shutdown' unless TrialApproval.authorised(state).last == ENV['TRIAL_PROJECT_SHA256']
        sleep 0.05
      end
    end
    abort 'Worker still active or shutdown unconfirmed' if File.exist?(marker) || File.symlink?(marker)
  end

  def binding_for(state, issue, commit)
    check_idle(state)
    launch, sha = TrialApproval.authorised(state)
    scope, questions = TrialApproval.decision(state)
    project = TrialApproval.read_file(File.join(state, 'project.json'))
    details = JSON.parse(project, object_class: UniqueFields)
    tickets = launch.fetch('tickets')
    current = TrialApproval.snapshot(state, scope, Digest::SHA256.hexdigest(project), launch.fetch('task'),
                                     launch.fetch('model'), launch.fetch('effort'), tickets, finished: launch)
    abort 'Launch or test inputs changed' unless current == launch
    proof = { 'launch_sha256' => sha, 'source_sha256' => scope.fetch('source_sha256'), 'issue' => issue,
              'decision_sha256' => scope.fetch('decision_sha256'), 'project' => details.fetch('id'),
              'checker_sha256' => scope.dig('tests', 'checker_sha256'), 'commit' => commit, 'base' => launch['seed_commit'] }
    relevant = issue ? [issue] : scope.dig('tests', 'ticket_by_issue').keys
    proof['decisions'] = questions.select { |q| !(q['issues'] & relevant).empty? }
    abort 'Unanswered question' if proof['decisions'].any? { |q| !q['resolution'] }
    spaces = File.join(state, 'control/workspaces')
    if issue
      abort 'Unapproved issue or launch' unless ENV['TRIAL_PROJECT_SHA256'] == sha && tickets.key?(issue)
      path = File.join(spaces, issue)
      abort 'Unexpected verification workspace' unless Dir.pwd == path
      ticket = tickets.fetch(issue)
      abort 'Ticket decisions changed' unless proof['decisions'] == ticket.fetch('decisions', [])
      proof['ticket'] = ticket.slice('title','description','id').merge('identifier' => issue)
      proof['predecessor_run'] = ticket.fetch('proof').fetch('verified_run') if ticket['requires']
      proof['worker_run'] = stopped_run(path, ticket)
      proof['run_limit'] = launch['resume_once'] == issue ? 2 : 1
      check_wait(path)
      ledger = File.join(spaces, '.opensymphony-orchestrator-state.json')
      if File.exist?(ledger) || File.symlink?(ledger)
        dispatch = JSON.parse(TrialApproval.read_file(ledger), object_class: UniqueFields).fetch('dispatch')
        wait = dispatch.dig(ticket.fetch('id'), 'wait')
        abort 'Unresolved scheduler wait' unless wait.nil? || %w[review checks].include?(wait['reason'])
      end
    else
      path = File.join(state, 'candidate')
      clean_candidate(path, commit)
      by_issue = relevant.to_h { |id| [id, receipt(state, scope, questions, id)] }
      reports = by_issue.values
      reports.each do |r|
        TrialApproval.checked_parent(state, details, scope, questions, r) { |parent| by_issue.fetch(parent) }
        active = tickets[r['issue']]
        check_completed_run(state, r, allow_retained: active.nil?)
        next unless active
        abort 'Ticket identity changed' unless active.slice('title','description','id') ==
          r.fetch('ticket').slice('title','description','id')
      end
      proof['ticket_runs'] = reports.map { |r| r.fetch('run_id') }
      keys = reports.map { |r| r.dig('ticket', 'id') }
      abort 'Missing or duplicate ticket identity' unless keys.uniq.size == relevant.size && !keys.include?(nil)
      (reports.map { |r| r.fetch('base') } + [launch['seed_commit']]).uniq.each do |base|
        abort 'Candidate outside approved history' unless system(ENVIRONMENT, '/usr/bin/git', '-C', path, 'merge-base',
          '--is-ancestor', base, commit, unsetenv_others: true, out: File::NULL, err: File::NULL)
      end
    end
    abort 'Unexpected product path' unless File.realpath(path) == path
    checks = issue ? ticket_checks(scope, issue) : scope.dig('tests', 'checks')
    seed = File.join(state, 'seed')
    clean_candidate(seed, launch.fetch('seed_commit'))
    initial = files(seed)
    actual = files(path, workspace: !issue.nil?)
    product = fingerprint(actual)
    if issue
      proof['changes'] = (initial.keys | actual.keys).each_with_object({}) do |name, delta|
        delta[name] = actual[name] if initial[name] != actual[name]
      end
    else
      expected = assembled_files(initial, reports)
      abort 'Combined product differs from verified ticket files. Recheck the assembly.' unless
        actual == expected && (reports.size != 1 || reports.first['product_sha256'] == product)
    end
    [path, checks, proof.merge('product_sha256' => product)]
  end

  def verify(state, issue: nil, commit: nil)
    check_idle(state, wait: true) if issue
    abort 'Verification stopped' if File.exist?(File.join(state, 'STOP'))
    binding = binding_for(state, issue, commit)
    path, checks, proof = binding
    record_latest(state, issue) if issue
    id = SecureRandom.hex(16)
    request = proof.merge('run_id' => id, 'path' => path, 'checks' => checks.map { |c| c.slice('id', 'level', 'action') })
    verifier = File.join(state, 'verifier')
    out, _, result = Open3.capture3(ENVIRONMENT, [verifier, verifier], chdir: state,
                                   stdin_data: JSON.generate(request), unsetenv_others: true)
    abort 'Verifier failed or produced no evidence' unless result.success? && !out.strip.empty?
    response = JSON.parse(out, object_class: UniqueFields)
    abort 'Wrong test run or product' unless response.is_a?(Hash) && response['run_id'] == id &&
      response['product_sha256'] == proof['product_sha256']
    rows = response['results']
    bad = failed_checks(checks, rows)
    report = proof.merge('run_id' => id, 'passed' => bad.empty?, 'results' => rows)
    file = File.join(state, "verification-#{id}.json")
    pending = file + '.pending'
    bytes = JSON.generate(report) + "\n"
    File.open(pending, 'wx', 0600) { |out| out.write(bytes) }
    abort 'Verification report changed' unless TrialApproval.read_file(pending) == bytes
    # The grant can change while the result is written. Keep disputed
    # evidence outside the set of completed reports, even after restart.
    abort 'Inputs changed during verification' unless !File.exist?(File.join(state, 'STOP')) &&
      binding == binding_for(state, issue, commit)
    still_approved = lambda do
      check_idle(state)
      abort 'Launch changed while saving proof' unless TrialApproval.authorised(state).last == proof['launch_sha256'] &&
        !File.exist?(File.join(state, 'STOP'))
    end
    still_approved.call
    File.link(pending, file)
    File.unlink(pending)
    abort "Failed checks #{bad.map { |c| c['id'] }.join(', ')} in #{File.basename(file)}" unless bad.empty?
    if issue
      record_latest(state, issue, { 'run_id' => id, 'sha256' => Digest::SHA256.hexdigest(bytes) }, &still_approved)
    end
    puts "#{issue || commit} passed #{checks.size} independent checks. See #{File.basename(file)}."
  end
end
