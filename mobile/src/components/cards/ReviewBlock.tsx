// A reply's `kite-review` block, the findings Kite asked for in JSON: each with how bad it is, what
// it is and where, which opens at a tap. The findings are checked as the computer checks them
// before they show (@shared/review).

import { useMemo } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import {
  parseReviewAnswer,
  REVIEW_SEVERITIES,
  type ParsedReview,
  type ReviewSeverity,
} from '@shared/review'
import { textKey, useDisclosure } from '../../ui/session/disclosure'
import { openFile } from '../../ui/session/fileRefs'
import { G, Icon } from '../../ui/session/icons'
import type { Look } from '../../ui/session/look'
import { MONO, type SessionTokens } from '../../ui/session/palette'

const SEVERITY_WORDS: Record<ReviewSeverity, string> = {
  critical: '严重',
  high: '高',
  medium: '中',
  low: '低',
}

function toneOf(severity: ReviewSeverity, { c, s }: SessionTokens): { ink: string; soft: string } {
  switch (severity) {
    case 'critical':
      return { ink: c.danger, soft: s.dangerSoft }
    case 'high':
      return { ink: c.accent, soft: s.accentSoft }
    case 'medium':
      return { ink: c.warning, soft: s.warningSoft }
    case 'low':
      return { ink: c.textSecondary, soft: c.fill }
  }
}

/** Shown before the rest is asked for. */
const FIRST = 6

export function ReviewBlock(props: { source: string; open: boolean; look: Look }) {
  const { source, open, look } = props
  const { c } = look.t
  const root = look.refs?.root ?? null
  const review = useMemo(
    () => (open || root === null ? null : parseReviewAnswer(source.trim(), root)),
    [source, open, root],
  )
  const [all, setAll] = useDisclosure(`review-all:${textKey(source)}`, false)
  if (!review) {
    return (
      <View style={[styles.frame, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Text style={[styles.body, { color: c.textSecondary }]}>
          {open ? '正在整理审查结果…' : '审查结果读不出来，请在电脑上看'}
        </Text>
      </View>
    )
  }
  const findings = [...review.findings].sort(
    (a, b) => REVIEW_SEVERITIES.indexOf(a.severity) - REVIEW_SEVERITIES.indexOf(b.severity),
  )
  const shown = all || findings.length <= FIRST + 1 ? findings : findings.slice(0, FIRST)
  return (
    <View style={[styles.frame, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.title}>
        <Icon
          icon={findings.length === 0 ? G.shieldCheck : G.search}
          size={15}
          color={findings.length === 0 ? c.success : c.textSecondary}
        />
        <Text style={[styles.titleText, { color: c.text }]}>
          {findings.length === 0 ? '审查没有发现问题' : `审查发现 ${findings.length} 个问题`}
        </Text>
      </View>
      {review.summary ? (
        <Text style={[styles.body, { color: c.textSecondary }]}>{review.summary}</Text>
      ) : null}
      {shown.map((finding, i) => (
        <Finding key={i} finding={finding} look={look} />
      ))}
      {shown.length < findings.length ? (
        <Pressable onPress={() => setAll(true)} accessibilityRole="button" hitSlop={8}>
          <Text style={[styles.body, { color: c.tint }]}>
            {`另外 ${findings.length - shown.length} 个`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

function Finding(props: { finding: ParsedReview['findings'][number]; look: Look }) {
  const { finding, look } = props
  const { c } = look.t
  const tone = toneOf(finding.severity, look.t)
  const { refs } = look
  const lines =
    finding.start === finding.end ? `${finding.start}` : `${finding.start}-${finding.end}`
  return (
    <Pressable
      onPress={refs ? () => openFile(refs.sessionId, finding.path, finding.start) : undefined}
      accessibilityRole={refs ? 'link' : undefined}
      style={({ pressed }) => [
        styles.finding,
        { borderTopColor: c.border, opacity: pressed && refs ? 0.6 : 1 },
      ]}
    >
      <View style={styles.findingHead}>
        <Text style={[styles.badge, { color: tone.ink, backgroundColor: tone.soft }]}>
          {SEVERITY_WORDS[finding.severity]}
        </Text>
        <Text style={[styles.name, { color: c.text }]}>{finding.title}</Text>
      </View>
      {finding.body ? (
        <Text style={[styles.body, { color: c.textSecondary }]}>{finding.body}</Text>
      ) : null}
      <Text
        style={[styles.place, { color: refs ? c.tint : c.textTertiary }]}
        numberOfLines={1}
        ellipsizeMode="head"
      >
        {`${finding.path}:${lines}`}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  frame: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 8 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  titleText: { flex: 1, fontSize: 15.5, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 13.5, lineHeight: 19.5 },
  finding: { gap: 4, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  findingHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  badge: {
    fontSize: 11.5,
    lineHeight: 17,
    fontWeight: '600',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  name: { flex: 1, fontSize: 14.5, lineHeight: 20, fontWeight: '500' },
  place: { fontFamily: MONO, fontSize: 11.5, lineHeight: 16 },
})
